#!/usr/bin/env bash
# Parallel psql sessions against the disposable Studio database of scripts/test-studio-trends-devices.sh.
# A race on a lock is staged with a "gate": one session holds the lock the racers need and releases it only after pg_stat_activity shows every
# racer waiting, so the racers really queue on the same lock. No network, no providers, no real devices.
# Usage: trends-devices-concurrency.sh <socket dir> <port> <log dir> <database>
set -euo pipefail
socket=$1; port=$2; logs=$3; database=$4
loc=dv-conc
psql_base=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$socket" --port="$port" --username=studio_test --dbname="$database" --set=ON_ERROR_STOP=1)
q() { "${psql_base[@]}" -qAt "$@"; }
fail() { echo "CONCURRENCY FAILED: $*" >&2; for f in "$logs"/dc-*.out "$logs"/dc-*.err; do [ -s "$f" ] && { echo "--- $f" >&2; tail -5 "$f" >&2; }; done; exit 1; }
rm -f "$logs"/dc-*.out "$logs"/dc-*.err
waiters_sql="(select count(*) from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and pid<>pg_backend_pid())"
mac() { printf 'd0000000-0000-4000-8000-0000000000c%s' "$1"; }
expiry="clock_timestamp()+interval '7 days'"

# gate <name> <waiters needed> <sql that takes the lock>. Starts the holder and returns once it holds the lock.
# The holder runs the lock SQL, then waits for the racers, then runs the optional finish SQL, then commits.
gate() {
  local name=$1 need=$2 lock_sql=$3
  "${psql_base[@]}" -q >"$logs/dc-$name.out" 2>"$logs/dc-$name.err" <<SQL &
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
  for _ in $(seq 1 200); do grep -q '^LOCKED$' "$logs/dc-$name.out" && return 0; sleep 0.025; done
  fail "gate $name never took its lock"
}
run() { local name=$1; shift; q -c "$1" >"$logs/dc-$name.out" 2>"$logs/dc-$name.err" & run_pid=$!; }
waitall() { wait_status=(); local pid; for pid in "$@"; do if wait "$pid"; then wait_status+=(0); else wait_status+=(1); fi; done; }
expect() { [ "$2" = "$3" ] || fail "$1: got <$2> want <$3>"; }
out() { cat "$logs/dc-$1.out"; }
# mkgrant <device number> <operation> <platforms sql array> [bytes] [seconds] [requests]: prints the grant id.
mkgrant() {
  local dests="'{}'::text[]"
  case "$2" in device_relay|cloud_browser) dests="array['youtube.com']" ;; esac
  q -c "select studio.studio_trends_device_grant_create('$loc','estio','dc_owner',null,'mac_companion','$(mac "$1")','$2',$3,$dests,$expiry,${4:-1048576},${5:-3600},${6:-100})->'grant'->>'id'"
}
grant_version() { q -c "select version from studio.studio_trends_device_grants where id='$1'"; }
open_sql() { # grant id, session id, platform
  echo "select studio.studio_trends_device_lease_open('$loc','estio','dc_owner','$1',$(grant_version "$1"),'$2','$3',null,true,array['local_browser_share','local_browser_read','device_relay','cloud_browser'])"
}
active_leases() { q -c "select count(*) from studio.studio_trends_device_leases where location_id='$loc' and $1 and stopped_at is null"; }

# ---- 1. The same session opened twice at once is one lease --------------------------------------------------------------
g1=$(mkgrant 1 local_browser_share "array['youtube']")
session_key="studio.trends.device.session:$loc:estio:session-conc-0001"
gate one 2 "select pg_advisory_xact_lock(hashtextextended('$session_key',0));"
run a "$(open_sql "$g1" session-conc-0001 youtube)"; pa=$run_pid
run b "$(open_sql "$g1" session-conc-0001 youtube)"; pb=$run_pid
waitall $pa $pb $gate_pid
expect "1: no process failed" "${wait_status[*]}" "0 0 0"
expect "1: one lease row" "$(q -c "select count(*) from studio.studio_trends_device_leases where location_id='$loc' and session_id='session-conc-0001'")" 1
reused=$( (out a; out b) | jq -r '[.ok, .reused] | @csv' | sort | tr '\n' ' ')
expect "1: both ok, one reused" "$reused" "true,false true,true "
expect "1: same lease id" "$( (out a; out b) | jq -r '.lease.id' | sort -u | wc -l | tr -d ' ')" 1
echo "1. Two simultaneous opens of one session made one lease (one created it, one reused it)."

# ---- 2. One session cannot run under two grants ---------------------------------------------------------------------------
g2=$(mkgrant 1 local_browser_read "array['youtube']")
session_key="studio.trends.device.session:$loc:estio:session-conc-0002"
gate two 2 "select pg_advisory_xact_lock(hashtextextended('$session_key',0));"
run a "$(open_sql "$g1" session-conc-0002 youtube)"; pa=$run_pid
run b "$(open_sql "$g2" session-conc-0002 youtube)"; pb=$run_pid
waitall $pa $pb $gate_pid
expect "2: no process failed" "${wait_status[*]}" "0 0 0"
expect "2: one active lease for the session" "$(active_leases "session_id='session-conc-0002'")" 1
outcome=$( (out a; out b) | jq -r '[.ok, (.reason // "")] | @csv' | sort | tr '\n' ' ')
expect "2: one ok, one session_in_use" "$outcome" "false,\"session_in_use\" true,\"\" "
echo "2. Two grants racing for one session: one lease, the other refused with session_in_use."

# ---- 3. The active-lease cap holds under a race ---------------------------------------------------------------------------
g3=$(mkgrant 2 local_browser_share "array['youtube']")
lease_lock="studio.trends.device.leases:$loc:estio:dc_owner"
# dc_owner already holds two leases from steps 1 and 2; stop them so the account cap (6) and the grant cap (3) are measured fresh.
q -c "select studio.studio_trends_device_stop_all('$loc','estio','dc_owner',null,null)" >/dev/null
gate cap 5 "select pg_advisory_xact_lock(hashtextextended('$lease_lock',0));"
pids=()
for n in 1 2 3 4 5; do run "cap$n" "$(open_sql "$g3" "session-cap-000$n" youtube)"; pids+=($run_pid); done
waitall "${pids[@]}" $gate_pid
expect "3: no process failed" "${wait_status[*]}" "0 0 0 0 0 0"
expect "3: three active leases" "$(active_leases "grant_id='$g3'")" 3
outcome=$( for n in 1 2 3 4 5; do out "cap$n" | jq -r '.ok'; done | sort | uniq -c | awk '{printf "%s:%s ", $2, $1}')
expect "3: three opened, two refused" "$outcome" "false:2 true:3 "
echo "3. Five simultaneous opens on one grant: exactly three leases (the cap), two refused."

# ---- 4. A revoke that is committing while a renewal waits ----------------------------------------------------------------
g4=$(mkgrant 3 local_browser_read "array['youtube']")
l4=$(q -c "$(open_sql "$g4" session-rev-race-1 youtube)" | jq -r '.lease.id')
before=$(q -c "select used_requests||'/'||used_bytes||'/'||renew_count from studio.studio_trends_device_leases where id='$l4'")
gate revoke 1 "select studio.studio_trends_device_grant_revoke('$loc','estio','dc_owner','$g4',null);"
run renew "select studio.studio_trends_device_lease_renew('$loc','estio','dc_owner','$l4',500,3,true,array['local_browser_read'])"; pr=$run_pid
waitall $pr $gate_pid
expect "4: no process failed" "${wait_status[*]}" "0 0"
result=$(out renew | jq -r '[.ok, .reason, .stopReason] | @csv')
expect "4: the renewal was refused after the revoke" "$result" 'false,"lease_stopped","grant_revoked"'
expect "4: the lease is stopped by the revoke" "$(q -c "select stop_reason from studio.studio_trends_device_leases where id='$l4'")" grant_revoked
expect "4: the late renewal added nothing" "$(q -c "select used_requests||'/'||used_bytes||'/'||renew_count from studio.studio_trends_device_leases where id='$l4'")" "$before"
echo "4. A renewal that waited on a committing revoke was refused and counted nothing."

# ---- 5. Two simultaneous creates of one grant ----------------------------------------------------------------------------
create_sql="select studio.studio_trends_device_grant_create('$loc','estio','dc_owner',null,'mac_companion','$(mac 4)','local_browser_share',array['youtube'],'{}'::text[],$expiry,1000,600,10)"
gate create 2 "select pg_advisory_xact_lock(hashtextextended('studio.trends.device.grant:$loc:estio:dc_owner:$(mac 4):local_browser_share',0));"
run a "$create_sql"; pa=$run_pid
run b "$create_sql"; pb=$run_pid
waitall $pa $pb $gate_pid
expect "5: no process failed" "${wait_status[*]}" "0 0 0"
outcome=$( (out a; out b) | jq -r '[.ok, (.reason // "")] | @csv' | sort | tr '\n' ' ')
expect "5: one grant, one grant_exists" "$outcome" "false,\"grant_exists\" true,\"\" "
expect "5: one active grant row" "$(q -c "select count(*) from studio.studio_trends_device_grants where location_id='$loc' and device_id='$(mac 4)' and operation='local_browser_share' and revoked_at is null")" 1
echo "5. Two simultaneous creates of one grant: one grant exists, the other refused with grant_exists."

# ---- 6. A device revoke that is committing while a lease opens -------------------------------------------------------------
g6=$(mkgrant 5 local_browser_read "array['youtube']")
gate device 1 "update studio.studio_devices set revoked_at=clock_timestamp() where id='$(mac 5)';"
run open "select studio.studio_trends_device_lease_open('$loc','estio','dc_owner','$g6',1,'session-dev-race-1','youtube',null,true,array['local_browser_share','local_browser_read'])"; po=$run_pid
waitall $po $gate_pid
expect "6: no process failed" "${wait_status[*]}" "0 0"
result=$(out open | jq -r '[.ok, .reason] | @csv')
expect "6: the open was refused after the device revoke" "$result" 'false,"grant_revoked"'
expect "6: no active lease on the revoked Mac" "$(active_leases "device_id='$(mac 5)'")" 0
expect "6: the grant was revoked with the device" "$(q -c "select revoke_reason from studio.studio_trends_device_grants where id='$g6'")" device_revoked
echo "6. A lease open that waited on a committing device revoke was refused; nothing stayed active."

# ---- 7. A device revoke that is committing while a renewal waits -----------------------------------------------------------
g7=$(mkgrant 6 local_browser_read "array['youtube']")
l7=$(q -c "$(open_sql "$g7" session-dev-race-2 youtube)" | jq -r '.lease.id')
gate device2 1 "update studio.studio_devices set revoked_at=clock_timestamp() where id='$(mac 6)';"
run renew "select studio.studio_trends_device_lease_renew('$loc','estio','dc_owner','$l7',10,1,true,array['local_browser_read'])"; pr=$run_pid
waitall $pr $gate_pid
expect "7: no process failed" "${wait_status[*]}" "0 0"
result=$(out renew | jq -r '[.ok, .reason, .stopReason] | @csv')
expect "7: the renewal was refused" "$result" 'false,"lease_stopped","device_revoked"'
expect "7: nothing counted" "$(q -c "select used_requests||'/'||used_bytes from studio.studio_trends_device_leases where id='$l7'")" "0/0"
echo "7. A renewal that waited on a committing device revoke was refused and counted nothing."

# ---- 8. Two simultaneous renewals cannot overshoot a limit ---------------------------------------------------------------
g8=$(mkgrant 3 local_browser_share "array['tiktok']" 1000000 3600 10)
l8=$(q -c "$(open_sql "$g8" session-lim-race-1 tiktok)" | jq -r '.lease.id')
gate limit 2 "select id from studio.studio_trends_device_leases where location_id='$loc' and id='$l8' for update;"
run a "select studio.studio_trends_device_lease_renew('$loc','estio','dc_owner','$l8',0,6,true,array['local_browser_share'])"; pa=$run_pid
run b "select studio.studio_trends_device_lease_renew('$loc','estio','dc_owner','$l8',0,6,true,array['local_browser_share'])"; pb=$run_pid
waitall $pa $pb $gate_pid
expect "8: no process failed" "${wait_status[*]}" "0 0 0"
outcome=$( (out a; out b) | jq -r '[.ok, (.reason // "")] | @csv' | sort | tr '\n' ' ')
expect "8: one counted, one limit_reached" "$outcome" "false,\"limit_reached\" true,\"\" "
expect "8: the counter stops at the limit" "$(q -c "select used_requests||'/'||coalesce(stop_reason,'') from studio.studio_trends_device_leases where id='$l8'")" "10/limit_reached"
echo "8. Two simultaneous renewals over a limit: one counted, the other stopped the lease; the counter stayed at the limit."

# ---- 9. Nothing outside the device tables changed --------------------------------------------------------------------------
expect "9: no jobs" "$(q -c "select count(*) from studio.studio_jobs")" 0
expect "9: no records" "$(q -c "select count(*) from studio.studio_records")" 0
echo "Studio Trends device concurrency scenarios passed."
