#!/usr/bin/env bash
# Parallel psql sessions against the disposable Studio database of scripts/test-studio-trends-monitor.sh.
# Races on a row lock are staged with a "gate": one session holds the lock the racers need and releases it only after
# pg_stat_activity shows every racer waiting, so the racers really queue on the same lock. Claimers use SKIP LOCKED and never wait,
# so their gate is a file the script writes once every claimer has finished. No network, no providers.
# Usage: trends-monitor-concurrency.sh <socket dir> <port> <log dir>
set -euo pipefail
socket=$1; port=$2; logs=$3
loc=mon-conc
psql_base=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$socket" --port="$port" --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1 --set=VERBOSITY=verbose)
q() { "${psql_base[@]}" -qAt "$@"; }
fail() { echo "CONCURRENCY FAILED: $*" >&2; for f in "$logs"/m-*.out "$logs"/m-*.err; do [ -s "$f" ] && { echo "--- $f" >&2; tail -5 "$f" >&2; }; done; exit 1; }
rm -f "$logs"/m-*.out "$logs"/m-*.err "$logs"/m-*.flag

waiters_sql="(select count(*) from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and pid<>pg_backend_pid())"
caps='{"callsPerRun":1,"youtubeProjectDaily":100000,"connectionDaily":100000,"locationDaily":{"google":100000,"meta":1,"tiktok":1},"appDaily":{"google":100000,"meta":100000,"tiktok":100000}}'

# gate <name> <waiters needed> <sql that takes the lock>. Starts the holder and returns once it holds the lock.
gate() {
  local name=$1 need=$2 lock_sql=$3
  "${psql_base[@]}" -q >"$logs/m-$name.out" 2>"$logs/m-$name.err" <<SQL &
begin;
$lock_sql
\echo LOCKED
do \$\$ begin
  for i in 1..800 loop
    perform pg_stat_clear_snapshot();
    if $waiters_sql >= $need then return; end if;
    perform pg_sleep(0.025);
  end loop;
  raise exception 'racers did not queue on the gate';
end \$\$;
commit;
SQL
  gate_pid=$!
  for _ in $(seq 1 200); do grep -q '^LOCKED$' "$logs/m-$name.out" && return 0; sleep 0.025; done
  fail "gate $name never took its lock"
}
# hold <name> <flag file> <sql that takes the lock>: holds the lock until the flag file exists (for claimers that never wait).
hold() {
  local name=$1 flag=$2 lock_sql=$3
  "${psql_base[@]}" -q >"$logs/m-$name.out" 2>"$logs/m-$name.err" <<SQL &
begin;
$lock_sql
\echo LOCKED
\! while [ ! -f '$flag' ]; do sleep 0.02; done
commit;
SQL
  gate_pid=$!
  for _ in $(seq 1 200); do grep -q '^LOCKED$' "$logs/m-$name.out" && return 0; sleep 0.025; done
  fail "hold $name never took its lock"
}
run() { local name=$1; shift; q -c "$1" >"$logs/m-$name.out" 2>"$logs/m-$name.err" & run_pid=$!; }
waitall() { wait_status=(); local pid; for pid in "$@"; do if wait "$pid"; then wait_status+=(0); else wait_status+=(1); fi; done; }

channel() { printf 'b0000000-0000-4000-8000-0000000003%02d' "$1"; }
ext() { printf 'UC%022d' "$1" | tr 0 x; }
# mk <n>: a started YouTube monitor on channel record n of the concurrency Location; prints its id.
mk() {
  local id v
  id=$(q -c "select studio.studio_trends_monitor_save('$loc','estio','mc_admin',null,null,'$(channel "$1")','youtube','youtube_channel','rival_public','$(ext "$1")',null,array['title','views'],null,null,null,60,100)->>'monitorId'")
  v=$(q -c "select version from studio.studio_trends_monitors where location_id='$loc' and id='$id'")
  q -c "select studio.studio_trends_monitor_start('$loc','estio','mc_admin','$id',$v,null,array['t.evidence.youtube'],array['monitor.schedule'])" >/dev/null
  echo "$id"
}
revoke() { q -c "select studio.studio_trends_monitor_revoke('$loc','estio','mc_admin','$1',null)->>'status'" >/dev/null; }
# Only the named monitors are due: every other active one is a day away.
only_due() { q -c "update studio.studio_trends_monitors set next_run_at=now()+interval '2 days' where status='active' and id<>all(string_to_array('$1',',')::uuid[]); update studio.studio_trends_monitors set next_run_at=now()-interval '1 minute', backoff_until=null, budget_hold_until=null where id=any(string_to_array('$1',',')::uuid[])" >/dev/null; }
claim_sql="select string_agg(x->>'run_id',',') from jsonb_array_elements(studio.studio_trends_claim_due_monitors(now(),100,'$caps'::jsonb)->'claimed') x"
other_counts() { q -c "select (select count(*) from studio.studio_records)||'/'||(select count(*) from studio.studio_jobs where kind<>'studio.trends_monitor')||'/'||(select count(*) from public.\"UserNotification\")"; }
# arm <monitor id>: claims the run of one monitor, leases its job, begins it. Sets run_id job_id worker lease.
arm() {
  only_due "$1"
  run_id=$(q -c "$claim_sql")
  [ -n "$run_id" ] || fail "arm: nothing claimed for $1"
  read -r job_id worker lease <<<"$(q -F' ' -c "select id, lease_owner, lease_token from studio.studio_claim_jobs('conc-worker',1,600)")"
  [ -n "${lease:-}" ] || fail "arm: no job leased"
  q -c "select studio.studio_trends_begin_run('$loc','$run_id','$job_id','$worker','$lease')->>'outcome'" >/dev/null
}
page_sql() { # run job worker lease cursor-version external-id observed-value
  echo "select studio.studio_trends_commit_page('$loc','$1','$2','$3','$4',$5,'next',jsonb_build_array(jsonb_build_object('externalId','$6','canonicalUrl','https://www.youtube.com/watch?v=$6','format','unknown','author','A','authorExternalId','UCA','publishedAt',now()-interval '2 hours','visibility','visible','deleteBy',now()+interval '30 days','evidenceId','t.evidence.youtube')),jsonb_build_array(jsonb_build_object('externalId','$6','metric','views','value',$7,'state','observed','precision','exact','definition','public views count','observedAt',now(),'deleteBy',now()+interval '30 days','evidenceId','t.evidence.youtube')),1,null)->>'outcome'"
}

q -c "select studio.studio_trends_set_enabled('$loc','estio','mc_admin',true,0)" >/dev/null
others_before=$(other_counts)
checks=0

# 1. Overlapping claimers never double-claim. Phase A: three monitors are locked by a gate, so the claimers see only the other three.
ids=(); for n in 1 2 3 4 5 6; do ids+=("$(mk "$n")"); done
all=$(IFS=,; echo "${ids[*]}")
only_due "$all"
flag="$logs/m-claimers-done.flag"
hold lockA "$flag" "select 1 from studio.studio_trends_monitors where location_id='$loc' and id in ('${ids[0]}','${ids[1]}','${ids[2]}') for update;"; g=$gate_pid
pids=()
for i in 1 2 3 4 5 6; do run "claimA-$i" "$claim_sql"; pids+=("$run_pid"); done
waitall "${pids[@]}"; for s in "${wait_status[@]}"; do [ "$s" = 0 ] || fail "1A: a claimer failed"; done
touch "$flag"; wait "$g" || fail "1A: holder"
claimedA=$(cat "$logs"/m-claimA-*.out | tr ',' '\n' | sed '/^$/d')
[ "$(echo "$claimedA" | wc -l | tr -d ' ')" = 3 ] || fail "1A: six claimers claimed $(echo "$claimedA" | wc -l | tr -d ' ') runs, want 3 (the unlocked monitors)"
[ "$(echo "$claimedA" | sort -u | wc -l | tr -d ' ')" = 3 ] || fail "1A: a run was claimed twice"
[ "$(q -c "select count(*) from studio.studio_trends_monitor_runs where location_id='$loc' and status='queued'")" = 3 ] || fail "1A: queued runs"
[ "$(q -c "select count(*) from studio.studio_jobs where location_id='$loc' and kind='studio.trends_monitor' and status='queued'")" = 3 ] || fail "1A: queued jobs"
[ "$(q -c "select count(*) from studio.studio_trends_monitor_runs r join studio.studio_trends_monitors m on m.location_id=r.location_id and m.id=r.monitor_id where m.id in ('${ids[0]}','${ids[1]}','${ids[2]}')")" = 0 ] || fail "1A: a locked monitor was claimed"
checks=$((checks+1)); echo "ok 1A six claimers with three monitors locked -> exactly the three free ones, once each"
# Phase B: no lock. Many claimers at once over the rest: every monitor has exactly one active run.
rm -f "$flag"
pids=()
for i in 1 2 3 4 5 6 7 8; do run "claimB-$i" "$claim_sql"; pids+=("$run_pid"); done
waitall "${pids[@]}"; for s in "${wait_status[@]}"; do [ "$s" = 0 ] || fail "1B: a claimer failed"; done
claimedB=$(cat "$logs"/m-claimB-*.out | tr ',' '\n' | sed '/^$/d')
[ "$(echo "$claimedB" | wc -l | tr -d ' ')" = 3 ] || fail "1B: eight claimers claimed $(echo "$claimedB" | wc -l | tr -d ' ') runs, want the remaining 3"
[ "$(echo "$claimedB" | sort -u | wc -l | tr -d ' ')" = 3 ] || fail "1B: a run was claimed twice"
[ "$(q -c "select count(*) from (select monitor_id from studio.studio_trends_monitor_runs where location_id='$loc' and status in ('queued','running') group by monitor_id having count(*)>1) x")" = 0 ] || fail "1B: a monitor has two active runs"
[ "$(q -c "select count(*) from studio.studio_trends_monitor_runs where location_id='$loc' and status in ('queued','running')")" = 6 ] || fail "1B: six active runs expected"
[ "$(q -c "select count(*) from studio.studio_jobs where location_id='$loc' and kind='studio.trends_monitor'")" = 6 ] || fail "1B: six jobs expected"
[ "$(q -c "select coalesce(sum(units),0) from studio.studio_trends_budget_usage where location_id='$loc' and day=(now() at time zone 'UTC')::date and budget_key like 'monitor:%'")" = 6 ] || fail "1B: six reserved calls expected"
checks=$((checks+1)); echo "ok 1B eight overlapping claimers -> the remaining three, never two runs for one monitor (6 runs, 6 jobs, 6 reservations)"
for id in "${ids[@]}"; do revoke "$id"; done
[ "$(q -c "select coalesce(sum(units),0) from studio.studio_trends_budget_usage where location_id='$loc' and day=(now() at time zone 'UTC')::date and budget_key like 'monitor:%'")" = 0 ] || fail "1: revoke must refund the reservations"
[ "$(q -c "select count(*) from studio.studio_jobs where location_id='$loc' and kind='studio.trends_monitor' and status='queued'")" = 0 ] || fail "1: revoke must cancel the queued jobs"

# 2. A commit racing a revoke: whoever takes the monitor lock first wins; nothing is written after the revoke.
for round in 1 2 3 4 5 6; do
  m=$(mk 7)
  arm "$m"
  cv=$(q -c "select version from studio.studio_trends_monitor_cursors where location_id='$loc' and monitor_id='$m'")
  post="VIDRACE00$round"
  gate commitrevoke 2 "select 1 from studio.studio_trends_monitors where location_id='$loc' and id='$m' for update;"; g=$gate_pid
  commit_sql=$(page_sql "$run_id" "$job_id" "$worker" "$lease" "$cv" "$post" 5)
  revoke_sql="select studio.studio_trends_monitor_revoke('$loc','estio','mc_admin','$m',null)->>'status'"
  if [ $((round % 2)) = 1 ]; then
    run commit "$commit_sql"; pc=$run_pid; for _ in $(seq 1 200); do [ "$(q -c "select $waiters_sql")" -ge 1 ] && break; sleep 0.025; done; run revoke "$revoke_sql"; pr=$run_pid
  else
    run revoke "$revoke_sql"; pr=$run_pid; for _ in $(seq 1 200); do [ "$(q -c "select $waiters_sql")" -ge 1 ] && break; sleep 0.025; done; run commit "$commit_sql"; pc=$run_pid
  fi
  wait "$g" || fail "2: gate round $round"
  waitall $pc $pr
  [ "${wait_status[1]}" = 0 ] || fail "2: the revoke must always succeed (round $round)"
  obs=$(q -c "select count(*) from studio.studio_trends_observations where location_id='$loc' and monitor_id='$m'")
  status=$(q -c "select status from studio.studio_trends_monitors where location_id='$loc' and id='$m'")
  [ "$status" = revoked ] || fail "2: monitor must end revoked, is $status"
  if [ "${wait_status[0]}" = 0 ]; then
    [ "$(cat "$logs/m-commit.out")" = committed ] && [ "$obs" = 1 ] || fail "2: the commit won but wrote $obs observations (round $round)"
    outcome=commit-first
    [ "$(q -c "select (revoked_at is not null)::text from studio.studio_trends_monitor_consents where location_id='$loc' and monitor_id='$m' and version=1")" = true ] || fail "2: consent not revoked"
  else
    grep -q 'ERROR:  42501' "$logs/m-commit.err" || fail "2: the losing commit must fail with 42501 (round $round)"
    grep -q 'run_not_active' "$logs/m-commit.err" || fail "2: the losing commit must name run_not_active (round $round)"
    [ "$obs" = 0 ] && [ "$(q -c "select count(*) from studio.studio_trends_contenders where location_id='$loc' and external_id='$post'")" = 0 ] || fail "2: the revoke won, yet the commit left data (round $round)"
    outcome=revoke-first
  fi
  [ "$(q -c "select status from studio.studio_trends_monitor_runs where location_id='$loc' and id='$run_id'")" != running ] || fail "2: the run is still running"
  q -c "select studio.studio_complete_job('$job_id','$worker','$lease','{}'::jsonb)" >/dev/null
  echo "   round $round: $outcome"
done
checks=$((checks+1)); echo "ok 2 six commit/revoke races -> a commit either completes before the revoke or fails 42501 and leaves nothing"

# 3. Two workers committing the same run and page; and a second worker without the lease.
m=$(mk 8)
arm "$m"
cv=$(q -c "select version from studio.studio_trends_monitor_cursors where location_id='$loc' and monitor_id='$m'")
gate samepage 3 "select 1 from studio.studio_trends_monitors where location_id='$loc' and id='$m' for update;"; g=$gate_pid
run page-a "$(page_sql "$run_id" "$job_id" "$worker" "$lease" "$cv" VIDSAME0001 7)"; pa=$run_pid
run page-b "$(page_sql "$run_id" "$job_id" "$worker" "$lease" "$cv" VIDSAME0001 7)"; pb=$run_pid
run page-c "$(page_sql "$run_id" "$job_id" "other-worker" "$(q -c 'select gen_random_uuid()')" "$cv" VIDSAME0001 7)"; pc=$run_pid
wait "$g" || fail "3: gate"; waitall $pa $pb $pc
[ "${wait_status[2]}" = 1 ] && grep -q 'ERROR:  40001' "$logs/m-page-c.err" && grep -q 'lease_lost' "$logs/m-page-c.err" || fail "3: a worker without the lease must fail with 40001 lease_lost"
[ "${wait_status[0]}${wait_status[1]}" = 00 ] || fail "3: both holders of the lease must get an answer"
[ "$(cat "$logs/m-page-a.out" "$logs/m-page-b.out" | sort | tr '\n' ' ')" = "already_committed committed " ] || fail "3: want one committed and one already_committed, got $(cat "$logs/m-page-a.out" "$logs/m-page-b.out" | tr '\n' ' ')"
[ "$(q -c "select count(*) from studio.studio_trends_observations where location_id='$loc' and monitor_id='$m'")" = 1 ] || fail "3: one observation expected"
[ "$(q -c "select count(*) from studio.studio_trends_contenders where location_id='$loc' and external_id='VIDSAME0001'")" = 1 ] || fail "3: one contender expected"
[ "$(q -c "select version from studio.studio_trends_monitor_cursors where location_id='$loc' and monitor_id='$m'")" = $((cv+1)) ] || fail "3: the cursor must advance exactly once"
[ "$(q -c "select calls_used from studio.studio_trends_monitor_runs where location_id='$loc' and id='$run_id'")" = 1 ] || fail "3: calls counted once"
[ "$(q -c "select coalesce(sum(units),0) from studio.studio_trends_budget_usage where location_id='$loc' and day=(now() at time zone 'UTC')::date and budget_key='monitor:$m'")" = 1 ] || fail "3: budget counted once"
q -c "select studio.studio_complete_job('$job_id','$worker','$lease','{}'::jsonb)" >/dev/null
checks=$((checks+1)); echo "ok 3 same run and page from two workers -> one commit, one already_committed; a worker without the lease gets 40001"

# 4. Notification storm: 40 pushes for 10 videos arrive together; one row per video, one acceptance each.
q -c "select studio.studio_trends_youtube_subscription_save('$loc','$m','https://www.youtube.com/xml/feeds/videos.xml?channel_id=$(ext 8)','$(printf '%064x' 4242)','{\"ciphertext\":\"Y2lwaGVy\",\"iv\":\"aXY=\",\"authTag\":\"dGFn\",\"keyId\":\"v1\"}'::jsonb,now()+interval '5 days','active')" >/dev/null
# The monitor of scenario 3 is still active (its run committed); a storm needs an active one.
gate storm 40 "select 1 from studio.studio_trends_monitors where location_id='$loc' and id='$m' for update;"; g=$gate_pid
pids=()
for i in $(seq 1 40); do v=$(( (i-1) % 10 + 1 )); run "note-$i" "select studio.studio_trends_record_youtube_notification('$(printf '%064x' 4242)','$(printf 'VIDSTORM%03d' "$v")',timestamptz '2026-12-18 10:00:00+00'+interval '1 minute'*$v)->>'outcome'"; pids+=("$run_pid"); done
wait "$g" || fail "4: gate"; waitall "${pids[@]}"; for s in "${wait_status[@]}"; do [ "$s" = 0 ] || fail "4: a notification failed"; done
[ "$(cat "$logs"/m-note-*.out | grep -c '^accepted$')" = 10 ] || fail "4: want 10 accepted, got $(cat "$logs"/m-note-*.out | grep -c '^accepted$')"
[ "$(cat "$logs"/m-note-*.out | grep -c '^duplicate$')" = 30 ] || fail "4: want 30 duplicates"
[ "$(q -c "select count(*) from studio.studio_trends_notifications where location_id='$loc' and monitor_id='$m'")" = 10 ] || fail "4: one row per video"
[ "$(q -c "select count(*) from studio.studio_trends_contenders where location_id='$loc' and external_id like 'VIDSTORM%'")" = 0 ] || fail "4: a notification created a contender"
[ "$(q -c "select count(*) from studio.studio_trends_monitor_runs where location_id='$loc' and monitor_id='$m' and status in ('queued','running')")" = 0 ] || fail "4: a notification created a run"
checks=$((checks+1)); echo "ok 4 40 simultaneous notifications for 10 videos -> 10 accepted, 30 duplicates, 10 rows, no run, no contender"

# 5. Purge racing commit: both always finish, nothing is left half-written.
for round in 1 2 3 4; do
  m=$(mk 5)
  arm "$m"
  cv=$(q -c "select version from studio.studio_trends_monitor_cursors where location_id='$loc' and monitor_id='$m'")
  post="VIDPURGE00$round"
  # An older contender of the monitor so the purge has something to remove.
  q -c "select studio.studio_trends_purge_expired(now(),10)" >/dev/null
  gate purgecommit 1 "select 1 from studio.studio_trends_monitors where location_id='$loc' and id='$m' for update;"; g=$gate_pid
  run commitp "$(page_sql "$run_id" "$job_id" "$worker" "$lease" "$cv" "$post" 9)"; pc=$run_pid
  run purgep "select studio.studio_trends_purge_expired(now()+interval '40 days',5000)->>'contendersDeleted'"; pp=$run_pid
  wait "$g" || fail "5: gate round $round"
  waitall $pc $pp
  [ "${wait_status[0]}${wait_status[1]}" = 00 ] || fail "5: round $round: commit or purge failed"
  [ "$(cat "$logs/m-commitp.out")" = committed ] || fail "5: round $round: the commit must succeed"
  [ "$(q -c "select count(*) from studio.studio_trends_observations o where o.location_id='$loc' and not exists (select 1 from studio.studio_trends_contenders c where c.location_id=o.location_id and c.id=o.contender_id)")" = 0 ] || fail "5: orphan observation"
  [ "$(q -c "select count(*) from studio.studio_trends_contenders c where c.location_id='$loc' and c.provenance='scheduled_monitor' and not exists (select 1 from studio.studio_trends_reviews r where r.location_id=c.location_id and r.contender_id=c.id)")" = 0 ] || fail "5: contender without a review row"
  [ "$(q -c "select count(*) from studio.studio_trends_origins o where o.location_id='$loc' and not exists (select 1 from studio.studio_trends_contenders c where c.location_id=o.location_id and c.id=o.contender_id)")" = 0 ] || fail "5: origin without a contender"
  [ "$(q -c "select count(*) from studio.studio_trends_observation_plan p where p.location_id='$loc' and not exists (select 1 from studio.studio_trends_contenders c where c.location_id=p.location_id and c.id=p.contender_id)")" = 0 ] || fail "5: plan row without a contender"
  q -c "select studio.studio_complete_job('$job_id','$worker','$lease','{}'::jsonb)" >/dev/null
  revoke "$m"
  echo "   round $round: purge deleted $(cat "$logs/m-purgep.out") contender(s)"
done
checks=$((checks+1)); echo "ok 5 four purge/commit races -> both finish, no orphan row"

[ "$(other_counts)" = "$others_before" ] || fail "a race wrote a Library record, a non-Trends job or a notice"
[ "$(q -c "select count(*) from studio.studio_jobs where location_id='$loc' and kind='studio.trends_monitor' and (route is not null or payload::text ~* '(cipher|secret|token|cursor)')")" = 0 ] || fail "a Trends job holds a route or a secret"
echo "Studio Trends monitoring concurrency checks passed: $checks scenarios."
