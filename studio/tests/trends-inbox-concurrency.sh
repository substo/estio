#!/usr/bin/env bash
# Parallel psql sessions against the disposable Studio database of scripts/test-studio-trends-inbox.sh.
# Each race is staged with a "gate": one session holds the lock the racers need and releases it only after
# pg_stat_activity shows every racer waiting (the snapshot is cleared on each look), so the racers really queue on the same lock. No network, no providers.
# Usage: trends-inbox-concurrency.sh <socket dir> <port> <log dir>
set -euo pipefail
socket=$1; port=$2; logs=$3
loc=trends-conc
psql_base=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$socket" --port="$port" --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1 --set=VERBOSITY=verbose)
q() { "${psql_base[@]}" -qAt "$@"; }
fail() { echo "CONCURRENCY FAILED: $*" >&2; for f in "$logs"/c-*.out "$logs"/c-*.err; do [ -s "$f" ] && { echo "--- $f" >&2; tail -5 "$f" >&2; }; done; exit 1; }
rm -f "$logs"/c-*.out "$logs"/c-*.err

# One waiter count query shared by every gate. Idle sessions are not counted.
waiters_sql="(select count(*) from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and pid<>pg_backend_pid())"

# gate <name> <waiters needed> <sql that takes the lock>. Starts the holder and returns once it holds the lock.
gate() {
  local name=$1 need=$2 lock_sql=$3
  "${psql_base[@]}" -q >"$logs/c-$name.out" 2>"$logs/c-$name.err" <<SQL &
begin;
$lock_sql
\echo LOCKED
do \$\$ begin
  for i in 1..600 loop
    perform pg_stat_clear_snapshot();
    if $waiters_sql >= $need then return; end if;
    perform pg_sleep(0.025);
  end loop;
  raise exception 'racers did not queue on the gate';
end \$\$;
commit;
SQL
  gate_pid=$!
  for _ in $(seq 1 200); do grep -q '^LOCKED$' "$logs/c-$name.out" && return 0; sleep 0.025; done
  fail "gate $name never took its lock"
}

# run <name> <sql>: starts one racer in the background; its pid is left in run_pid.
run() { local name=$1; shift; q -c "$1" >"$logs/c-$name.out" 2>"$logs/c-$name.err" & run_pid=$!; }
# waitall <pid>...: waits for all, returns 0 when every one succeeded. Statuses are kept in wait_status.
waitall() { wait_status=(); local pid; for pid in "$@"; do if wait "$pid"; then wait_status+=(0); else wait_status+=(1); fi; done; }
sql_submit() { # member key external-id canonical submitted
  echo "select (r->>'contenderId')||' '||(r->>'created') from (select studio.studio_trends_submit_link('$loc','estio','$1','$2'::uuid,'paste','${6:-instagram}','${7:-post}',$3,'$4','$5','unknown',null,'t.manual.link.test',null,null,null) r) x"
}
new_contender() { # external-id canonical -> contender id (committed, version 1)
  q -c "select studio.studio_trends_submit_link('$loc','estio','tc_member_1',gen_random_uuid(),'paste','instagram','post','$1','$2','$2','unknown',null,'t.manual.link.test',null,null,null)->>'contenderId'"
}
counts() { q -c "select (select count(*) from studio.studio_records)||'/'||(select count(*) from studio.studio_jobs)||'/'||(select count(*) from public.\"UserNotification\")"; }

q -c "select studio.studio_trends_set_enabled('$loc','estio','tc_admin',true,0)" >/dev/null
jobs_before=$(q -c "select count(*) from studio.studio_jobs")
checks=0

# 1. Simultaneous submits of aliased URLs: one contender per post, however the queue is ordered.
gate submit 8 "select pg_advisory_xact_lock(hashtextextended('trends-intake:$loc',0));"; g=$gate_pid
pids=()
n=0
for m in tc_member_1 tc_member_2 tc_member_3 tc_admin; do
  n=$((n+1))
  run "submit-ig-$n" "$(sql_submit $m "$(printf '20000000-0000-4000-8000-%012d' $n)" "'CONC1'" "https://www.instagram.com/$([ $((n % 2)) = 0 ] && echo reel || echo p)/CONC1/" "https://www.instagram.com/$([ $((n % 2)) = 0 ] && echo reel || echo p)/CONC1/")"; pids+=($run_pid)
  run "submit-tt-$n" "$(sql_submit $m "$(printf '20000000-0000-4000-8000-%012d' $((n+10)))" null "$([ $((n % 2)) = 0 ] && echo https://www.tiktok.com/t/ZCONC/ || echo https://vm.tiktok.com/ZCONC/)" "https://vm.tiktok.com/ZCONC/" tiktok short_link)"; pids+=($run_pid)
done
wait "$g" || fail "submit gate"
waitall "${pids[@]}"; for s in "${wait_status[@]}"; do [ "$s" = 0 ] || fail "a simultaneous submit failed"; done
ig=$(cat "$logs"/c-submit-ig-*.out | cut -d' ' -f1 | sort -u | wc -l | tr -d ' ')
tt=$(cat "$logs"/c-submit-tt-*.out | cut -d' ' -f1 | sort -u | wc -l | tr -d ' ')
[ "$ig" = 1 ] && [ "$tt" = 1 ] || fail "aliased submits produced $ig Instagram and $tt TikTok contenders, want 1 each"
[ "$(cat "$logs"/c-submit-ig-*.out | grep -c ' true$')" = 1 ] || fail "exactly one Instagram submit must report created"
[ "$(cat "$logs"/c-submit-tt-*.out | grep -c ' true$')" = 1 ] || fail "exactly one TikTok submit must report created"
[ "$(q -c "select count(*) from studio.studio_trends_contenders where location_id='$loc'")" = 2 ] || fail "contender rows"
[ "$(q -c "select count(*) from studio.studio_trends_origins where location_id='$loc'")" = 8 ] || fail "every submit keeps its own origin"
[ "$(q -c "select count(*) from studio.studio_trends_reviews where location_id='$loc'")" = 2 ] || fail "review rows"
checks=$((checks+1)); echo "ok 1 simultaneous submits of aliased URLs -> one contender per post (8 submits, 2 contenders)"

# 2. Simultaneous imports by two members: one source, the same record id for both.
c=$(new_contender CONCIMP1 https://www.instagram.com/p/CONCIMP1/)
before=$(counts)
gate import2 2 "select 1 from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c' for update;"; g=$gate_pid
run imp-a "select (r->>'recordId')||' '||(r->>'reused') from (select studio.studio_trends_import_link('$loc','estio','tc_member_1','$c',1) r) x"; pa=$run_pid
run imp-b "select (r->>'recordId')||' '||(r->>'reused') from (select studio.studio_trends_import_link('$loc','estio','tc_member_2','$c',1) r) x"; pb=$run_pid
wait "$g" || fail "import gate"; waitall $pa $pb
[ "${wait_status[0]}${wait_status[1]}" = 00 ] || fail "simultaneous imports failed"
ra=$(cut -d' ' -f1 "$logs/c-imp-a.out"); rb=$(cut -d' ' -f1 "$logs/c-imp-b.out")
[ -n "$ra" ] && [ "$ra" = "$rb" ] || fail "imports returned different records: $ra vs $rb"
[ "$(cat "$logs/c-imp-a.out" "$logs/c-imp-b.out" | grep -c ' false$')" = 1 ] || fail "exactly one import must create the source"
[ "$(q -c "select count(*) from studio.studio_records where location_id='$loc' and payload->>'url'='https://www.instagram.com/p/CONCIMP1/'")" = 1 ] || fail "two sources for one link"
[ "$(counts)" = "$(echo "$before" | awk -F/ '{print $1+1"/"$2"/"$3}')" ] || fail "import changed more than one record or created a job or notice"
checks=$((checks+1)); echo "ok 2 simultaneous imports by two members -> one source, same record id"

# 3. Import racing a direct Library save of the same URL (the same advisory lock, the same locked existence check and insert).
direct_sql() { # url -> SQL for a session doing importStudioLibrary's locked check and insert
  cat <<SQL
begin;
select pg_advisory_xact_lock(hashtextextended('library-import:$loc',0));
do \$\$ begin
  if not exists (select 1 from studio.studio_records where location_id='$loc' and kind in ('reference','channel') and deleted_at is null and (source_url='$1' or payload->>'url'='$1')) then
    perform studio.studio_save_record('$loc',gen_random_uuid(),'reference','Direct Library save',
      jsonb_build_object('url','$1','platform','instagram','summaryStatus','pending','importRequestKeys',jsonb_build_array('estio:tc_member_3:direct')),0,'tc_member_3');
  end if;
end \$\$;
commit;
SQL
}
# 3a. The direct save holds the lock first; the import queues behind it, then must reuse that source and not modify it.
url=https://www.instagram.com/p/CONCDIR2/
c=$(new_contender CONCDIR2 $url)
"${psql_base[@]}" -q >"$logs/c-direct2.out" 2>"$logs/c-direct2.err" <<SQL &
begin;
select pg_advisory_xact_lock(hashtextextended('library-import:$loc',0));
\echo LOCKED
do \$\$ begin
  if exists (select 1 from studio.studio_records where location_id='$loc' and payload->>'url'='$url') then raise exception 'source already exists'; end if;
  for i in 1..600 loop perform pg_stat_clear_snapshot(); if $waiters_sql >= 1 then exit; end if; perform pg_sleep(0.025); end loop;
  perform pg_stat_clear_snapshot();
  if $waiters_sql < 1 then raise exception 'the import did not queue behind the Library import lock'; end if;
  perform studio.studio_save_record('$loc','30000000-0000-4000-8000-000000000002','reference','Direct Library save',
    jsonb_build_object('url','$url','platform','instagram','summaryStatus','pending','importRequestKeys',jsonb_build_array('estio:tc_member_3:direct')),0,'tc_member_3');
end \$\$;
commit;
SQL
d=$!
for _ in $(seq 1 200); do grep -q '^LOCKED$' "$logs/c-direct2.out" && break; sleep 0.025; done
grep -q '^LOCKED$' "$logs/c-direct2.out" || fail "3a: direct session never took the lock"
run imp-direct2 "select (r->>'recordId')||' '||(r->>'reused') from (select studio.studio_trends_import_link('$loc','estio','tc_member_1','$c',1) r) x"; pi=$run_pid
wait $d || fail "3a: direct session"
waitall $pi; [ "${wait_status[0]}" = 0 ] || fail "3a: import failed"
[ "$(cat "$logs/c-imp-direct2.out")" = "30000000-0000-4000-8000-000000000002 true" ] || fail "3a: import must reuse the direct source, got $(cat "$logs/c-imp-direct2.out")"
[ "$(q -c "select count(*) from studio.studio_records where location_id='$loc' and payload->>'url'='$url'")" = 1 ] || fail "3a: one source for the URL"
[ "$(q -c "select version||'|'||title||'|'||(payload ? 'linkOnly')::text||'|'||(payload ? 'trendsContenderId')::text from studio.studio_records where location_id='$loc' and id='30000000-0000-4000-8000-000000000002'")" = "1|Direct Library save|false|false" ] || fail "3a: the direct source was modified"
checks=$((checks+1)); echo "ok 3a import racing a direct Library save reuses that source and leaves it untouched"

# 3b. Both queued on the same lock in either order: whoever wins, one source, and import and direct agree on it.
for round in 1 2 3 4 5 6; do
  url="https://www.instagram.com/p/CONCRACE$round/"
  c=$(new_contender CONCRACE$round "$url")
  gate race 2 "select pg_advisory_xact_lock(hashtextextended('library-import:$loc',0));"; g=$gate_pid
  if [ $((round % 2)) = 1 ]; then first=import; else first=direct; fi
  start_import() { run imp-race "select (r->>'recordId')||' '||(r->>'reused') from (select studio.studio_trends_import_link('$loc','estio','tc_member_1','$c',1) r) x"; race_import=$run_pid; }
  start_direct() { direct_sql "$url" | "${psql_base[@]}" -q >"$logs/c-direct-race.out" 2>"$logs/c-direct-race.err" & race_direct=$!; }
  if [ $first = import ]; then start_import; else start_direct; fi
  for _ in $(seq 1 200); do [ "$(q -c "select $waiters_sql")" -ge 1 ] && break; sleep 0.025; done
  if [ $first = import ]; then start_direct; else start_import; fi
  wait "$g" || fail "race gate round $round"
  wait "$race_direct" || fail "direct session failed in round $round"
  waitall $race_import; [ "${wait_status[0]}" = 0 ] || fail "import failed in round $round"
  [ "$(q -c "select count(*) from studio.studio_records where location_id='$loc' and payload->>'url'='$url'")" = 1 ] || fail "round $round: two sources for one URL"
  rid=$(cut -d' ' -f1 "$logs/c-imp-race.out")
  [ "$(q -c "select id from studio.studio_records where location_id='$loc' and payload->>'url'='$url'")" = "$rid" ] || fail "round $round: import returned a record that is not the one source"
  linkonly=$(q -c "select (payload ? 'linkOnly')::text from studio.studio_records where location_id='$loc' and id='$rid'")
  reused=$(cut -d' ' -f2 "$logs/c-imp-race.out")
  { [ "$linkonly" = true ] && [ "$reused" = false ]; } || { [ "$linkonly" = false ] && [ "$reused" = true ]; } || fail "round $round: reused=$reused but linkOnly=$linkonly"
  echo "   round $round: first=$first winner=$([ "$linkonly" = true ] && echo trends-import || echo direct-save)"
done
checks=$((checks+1)); echo "ok 3b six import/direct-save races -> one source each, consistent winner"

# 4. Two decisions on the same version: one wins, the other gets 40001 with the current state.
c=$(new_contender CONCDEC1 https://www.instagram.com/p/CONCDEC1/)
gate decide 2 "select 1 from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c' for update;"; g=$gate_pid
run dec-a "select studio.studio_trends_decide('$loc','estio','tc_member_1','$c','shortlist',1,null)::text"; pa=$run_pid
run dec-b "select studio.studio_trends_decide('$loc','estio','tc_member_2','$c','dismiss',1,'off_topic')::text"; pb=$run_pid
wait "$g" || fail "decide gate"; waitall $pa $pb
[ "${wait_status[0]}${wait_status[1]}" = 01 ] || [ "${wait_status[0]}${wait_status[1]}" = 10 ] || fail "exactly one decision must win, got ${wait_status[*]}"
loser=$([ "${wait_status[0]}" = 1 ] && echo dec-a || echo dec-b)
grep -q 'ERROR:  40001' "$logs/c-$loser.err" || fail "the losing decision must fail with 40001"
grep -q 'version_conflict' "$logs/c-$loser.err" || fail "the losing decision must name version_conflict"
[ "$(q -c "select version from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c'")" = 2 ] || fail "version must advance exactly once"
[ "$(q -c "select count(*) from studio.studio_trends_review_events where location_id='$loc' and contender_id='$c' and action<>'add'")" = 1 ] || fail "exactly one decision event"
checks=$((checks+1)); echo "ok 4 decide racing decide -> one wins ($([ $loser = dec-a ] && echo dismiss || echo shortlist)), the other 40001"

# 4b. A decision racing an import of the same version: one wins, the other 40001.
url=https://www.instagram.com/p/CONCDEC2/
c=$(new_contender CONCDEC2 $url)
before=$(counts)
gate decimp 2 "select 1 from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c' for update;"; g=$gate_pid
run dec-c "select studio.studio_trends_decide('$loc','estio','tc_member_1','$c','dismiss',1,null)::text"; pa=$run_pid
run imp-c "select studio.studio_trends_import_link('$loc','estio','tc_member_2','$c',1)::text"; pb=$run_pid
wait "$g" || fail "decide/import gate"; waitall $pa $pb
[ "${wait_status[0]}${wait_status[1]}" = 01 ] || [ "${wait_status[0]}${wait_status[1]}" = 10 ] || fail "exactly one of decide/import must win, got ${wait_status[*]}"
loser=$([ "${wait_status[0]}" = 1 ] && echo dec-c || echo imp-c)
grep -q 'ERROR:  40001' "$logs/c-$loser.err" || fail "the loser must fail with 40001"
[ "$(q -c "select version from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c'")" = 2 ] || fail "version must advance exactly once"
sources=$(q -c "select count(*) from studio.studio_records where location_id='$loc' and payload->>'url'='$url'")
state=$(q -c "select state from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c'")
{ [ "$state" = imported ] && [ "$sources" = 1 ]; } || { [ "$state" = dismissed ] && [ "$sources" = 0 ]; } || fail "state $state with $sources sources"
checks=$((checks+1)); echo "ok 4b decide racing import -> one wins ($state), the other 40001, sources=$sources"

# 5. Membership removed while the import waits on the member's own row lock: denied, no source, contender still reviewable.
url=https://www.instagram.com/p/CONCREM1/
c=$(new_contender CONCREM1 $url)
before=$(counts)
gate remove 1 "delete from public.\"UserLocationRole\" where \"userId\"='estio:tc_member_3' and \"locationId\"='$loc';"; g=$gate_pid
run imp-removed "select studio.studio_trends_import_link('$loc','estio','tc_member_3','$c',1)::text"; pi=$run_pid
wait "$g" || fail "removal gate"; waitall $pi
[ "${wait_status[0]}" = 1 ] || fail "5: the removed member's import must fail"
grep -q 'ERROR:  42501' "$logs/c-imp-removed.err" || fail "5: want 42501"
grep -q 'not_member' "$logs/c-imp-removed.err" || fail "5: want not_member"
[ "$(q -c "select count(*) from studio.studio_records where location_id='$loc' and payload->>'url'='$url'")" = 0 ] || fail "5: a source exists for a removed member"
[ "$(q -c "select state||':'||version from studio.studio_trends_reviews where location_id='$loc' and contender_id='$c'")" = new:1 ] || fail "5: the contender must stay reviewable"
[ "$(counts)" = "$before" ] || fail "5: counts moved"
q -c "select public.test_member('$loc','tc_member_3','member')" >/dev/null
checks=$((checks+1)); echo "ok 5 membership removed while the import waits -> 42501, no source, contender unchanged"

# 6. The switch turned off while a submit waits on the settings row: the submit is refused.
v=$(q -c "select version from studio.studio_trends_settings where location_id='$loc'")
contenders=$(q -c "select count(*) from studio.studio_trends_contenders where location_id='$loc'")
gate switch 1 "select studio.studio_trends_set_enabled('$loc','estio','tc_admin',false,$v);"; g=$gate_pid
run sub-off "$(sql_submit tc_member_1 30000000-0000-4000-8000-0000000000aa "'CONCOFF'" https://www.instagram.com/p/CONCOFF/ https://www.instagram.com/p/CONCOFF/)"; ps=$run_pid
wait "$g" || fail "switch gate"; waitall $ps
[ "${wait_status[0]}" = 1 ] || fail "6: a submit must not succeed after the switch went off"
grep -q 'ERROR:  55000' "$logs/c-sub-off.err" || fail "6: want 55000"
[ "$(q -c "select count(*) from studio.studio_trends_contenders where location_id='$loc'")" = "$contenders" ] || fail "6: a contender was stored while off"
checks=$((checks+1)); echo "ok 6 switch turned off while a submit waits -> 55000, nothing stored"

[ "$(q -c "select count(*) from studio.studio_jobs")" = "$jobs_before" ] || fail "a race created a studio_jobs row"
echo "Studio Trends review inbox concurrency checks passed: $checks scenarios."
