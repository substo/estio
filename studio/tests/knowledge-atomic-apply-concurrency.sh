#!/usr/bin/env bash
# Race two writers on one Statement head, then two requests for one receipt, on the disposable harness socket.
# Synthetic fixtures only. The script switches the versioned writer on and puts the gate back when it ends.
set -euo pipefail
studio_socket=$1
studio_logs=$2
studio_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$studio_socket" --port=55439 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1 --quiet)
restore_gate() {
  "${studio_psql[@]}" --command="CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS \$\$ SELECT false \$\$" >/dev/null 2>&1 || true
}
# This test commits a baseline copy and native Statements. Later suites expect empty v2 tables, so
# clear them as the owner with triggers off. Only this disposable cluster does this.
clear_v2() {
  "${studio_psql[@]}" --command="SET session_replication_role=replica; TRUNCATE studio.studio_knowledge_statement_links, studio.studio_knowledge_change_effects, studio.studio_knowledge_changes, studio.studio_knowledge_overview_stamps, studio.studio_knowledge_quote_anchors, studio.studio_knowledge_statement_evidence, studio.studio_knowledge_statement_revisions, studio.studio_knowledge_statements, studio.studio_knowledge_paste_sections, studio.studio_knowledge_paste_runs, studio.studio_knowledge_paste_units, studio.studio_knowledge_paste_versions, studio.studio_knowledge_paste_submissions" >/dev/null 2>&1 || true
}
trap 'restore_gate; clear_v2' EXIT

fixture=$(cat lib/studio/knowledge-eval/phase1-eval.fixture.json)
setup_log="$studio_logs/knowledge-apply-race-setup.log"
"${studio_psql[@]}" --tuples-only --no-align --set=fixture="$fixture" >"$setup_log" 2>&1 <<'SQL'
\i studio/tests/knowledge-atomic-apply-fixture.sql
SELECT set_config('studio.test_knowledge_eval', :'fixture', false) IS NOT NULL AS loaded \gset
DO $$
DECLARE
  loc text := 'kb-apply-race'; actor text := 'kb-race-owner'; token text := repeat('c5',32);
  setup jsonb; subject uuid; topic uuid; src uuid; head uuid := gen_random_uuid(); staged jsonb;
  qa text := 'Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time.';
  qb text := 'Local models must fit a 12 GB Apple-silicon Mac, with one model loaded at a time.';
  qc text := 'The word Location names a customer: a business together with its team.';
  other uuid := gen_random_uuid();
BEGIN
  setup := public.test_knowledge_agent_fixture(loc,actor,'codex',token,'KBRACEXQ');
  subject := (setup->>'subject')::uuid; topic := (setup->>'alerts')::uuid;
  SELECT source_id INTO STRICT src FROM studio.studio_knowledge_insights WHERE location_id=loc AND id=(setup->>'takeaway')::uuid;
  UPDATE studio.studio_devices SET report=report||'{"knowledgeAgentPasteVersion":2}' WHERE id=(setup->>'device')::uuid;
  INSERT INTO studio.studio_knowledge_insights(location_id,id,source_id,topic_id,status,statement,payload,authority)
  VALUES (loc,head,src,topic,'approved',current_setting('studio.test_knowledge_eval')::jsonb#>>'{base,facts,8,statement}','{}','internal'),
    (loc,other,src,topic,'approved',current_setting('studio.test_knowledge_eval')::jsonb#>>'{base,facts,2,statement}','{}','internal');
  staged := pg_temp.stage(loc,actor,token,subject,topic,qa||' '||qb||' '||qc,jsonb_build_object(
    'reads',jsonb_build_array(head,other),'changes',jsonb_build_array(
      jsonb_build_object('key','race-a','op','revise','quote',qa,'text',qa,'targets',jsonb_build_array(head),'base',jsonb_build_object(head,1)),
      jsonb_build_object('key','race-b','op','revise','quote',qb,'text',qb,'targets',jsonb_build_array(head),'base',jsonb_build_object(head,1)),
      jsonb_build_object('key','race-c','op','confirm','quote',qc,'targets',jsonb_build_array(other),'base',jsonb_build_object(other,1)))));
  RAISE NOTICE 'RACE % % % % % %',loc,actor,head,pg_temp.receipt(loc,staged,'race-a'),pg_temp.receipt(loc,staged,'race-b'),pg_temp.receipt(loc,staged,'race-c');
END $$;
SELECT studio.studio_knowledge_copy_baseline();
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;
SQL
read -r _ studio_loc studio_actor studio_head receipt_a receipt_b receipt_c < <(grep -o 'RACE .*' "$setup_log" | head -1)
[[ -n "${receipt_c:-}" ]] || { cat "$setup_log"; exit 1; }

# Round one: writer A holds the Knowledge lock while writer B, on the same head, waits. A wins, B gets a stale result.
race_a="$studio_logs/knowledge-apply-race-a.log"
"${studio_psql[@]}" --tuples-only --no-align >"$race_a" 2>&1 <<SQL &
begin;
select studio.studio_knowledge_apply_proposal('$studio_loc','substo','$studio_actor',gen_random_uuid(),'$receipt_a','auto')->>'outcome';
\echo LOCKED
do \$\$ declare n integer; begin
 for n in 1..250 loop
  perform pg_stat_clear_snapshot();
  if exists(select 1 from pg_stat_activity where application_name='studio-knowledge-apply-b' and wait_event='advisory') then return; end if;
  perform pg_sleep(0.02);
 end loop;
 raise exception 'The second writer did not reach the Knowledge lock';
end \$\$;
commit;
SQL
studio_a=$!
studio_ready=false
for studio_poll in {1..100}; do
  if grep -q '^LOCKED$' "$race_a"; then studio_ready=true; break; fi
  sleep 0.05
done
if [[ "$studio_ready" != true ]]; then wait "$studio_a" || true; cat "$race_a"; exit 1; fi
race_b="$studio_logs/knowledge-apply-race-b.log"
PGAPPNAME=studio-knowledge-apply-b "${studio_psql[@]}" --tuples-only --no-align >"$race_b" 2>&1 <<SQL &
select studio.studio_knowledge_apply_proposal('$studio_loc','substo','$studio_actor',gen_random_uuid(),'$receipt_b','auto')::text;
SQL
studio_b=$!
wait "$studio_a" || { cat "$race_a"; exit 1; }
wait "$studio_b" || { cat "$race_b"; exit 1; }
grep -q '^applied$' "$race_a"
grep -q '"outcome": "stale"' "$race_b"
grep -q '"currentRevision": 2' "$race_b"
"${studio_psql[@]}" --tuples-only --no-align >"$studio_logs/knowledge-apply-race-check.log" 2>&1 <<SQL
do \$\$ begin
 assert (select head_revision from studio.studio_knowledge_statements where location_id='$studio_loc' and id='$studio_head')=2;
 assert (select count(*) from studio.studio_knowledge_statement_revisions where location_id='$studio_loc' and statement_id='$studio_head')=2;
 assert (select count(*) from studio.studio_knowledge_changes where location_id='$studio_loc' and kind='revise')=1;
 assert not exists (select 1 from studio.studio_knowledge_changes where location_id='$studio_loc' and idempotency_key='$receipt_b');
end \$\$;
SQL

# Round two: the same receipt arrives twice at once under two request IDs. One change set results.
race_c="$studio_logs/knowledge-apply-same-a.log"
"${studio_psql[@]}" --tuples-only --no-align >"$race_c" 2>&1 <<SQL &
begin;
select studio.studio_knowledge_apply_proposal('$studio_loc','substo','$studio_actor',gen_random_uuid(),'$receipt_c','auto')->>'changeId';
\echo LOCKED
do \$\$ declare n integer; begin
 for n in 1..250 loop
  perform pg_stat_clear_snapshot();
  if exists(select 1 from pg_stat_activity where application_name='studio-knowledge-apply-d' and wait_event='advisory') then return; end if;
  perform pg_sleep(0.02);
 end loop;
 raise exception 'The retry did not reach the Knowledge lock';
end \$\$;
commit;
SQL
studio_a=$!
studio_ready=false
for studio_poll in {1..100}; do
  if grep -q '^LOCKED$' "$race_c"; then studio_ready=true; break; fi
  sleep 0.05
done
if [[ "$studio_ready" != true ]]; then wait "$studio_a" || true; cat "$race_c"; exit 1; fi
race_d="$studio_logs/knowledge-apply-same-b.log"
PGAPPNAME=studio-knowledge-apply-d "${studio_psql[@]}" --tuples-only --no-align >"$race_d" 2>&1 <<SQL &
select studio.studio_knowledge_apply_proposal('$studio_loc','substo','$studio_actor',gen_random_uuid(),'$receipt_c','auto')->>'replayed';
SQL
studio_b=$!
wait "$studio_a" || { cat "$race_c"; exit 1; }
wait "$studio_b" || { cat "$race_d"; exit 1; }
grep -q '^true$' "$race_d"
"${studio_psql[@]}" --tuples-only --no-align >"$studio_logs/knowledge-apply-same-check.log" 2>&1 <<SQL
do \$\$ begin
 assert (select count(*) from studio.studio_knowledge_changes where location_id='$studio_loc' and idempotency_key='$receipt_c')=1;
 assert (select count(*) from studio.studio_knowledge_change_effects e join studio.studio_knowledge_changes c on (c.location_id,c.id)=(e.location_id,e.change_id)
   where c.location_id='$studio_loc' and c.idempotency_key='$receipt_c')=1;
end \$\$;
SQL
echo 'Knowledge apply races passed.'
