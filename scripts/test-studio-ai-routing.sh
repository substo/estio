#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${1:-}" == --reply-setup ]]; then
  [[ $# == 1 || ( $# == 2 && "$2" == --use-subscription ) ]] || exit 2
  export TMPDIR=/tmp
fi
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
routing_test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-studio-test.XXXXXX")
cleanup() { pg_ctl -D "$routing_test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$routing_test_dir"; }
trap cleanup EXIT
initdb -D "$routing_test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$routing_test_dir/init.log"
mkdir "$routing_test_dir/socket"
pg_ctl -D "$routing_test_dir/db" -l "$routing_test_dir/server.log" -o "-k $routing_test_dir/socket -h '' -p 55439" -w start >/dev/null
routing_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$routing_test_dir/socket" --port=55439 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${routing_psql[@]}" --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$routing_test_dir/setup.log"
for migration in 20261028190000_brand_profile 20261105100000_studio_ai_key_from_settings 20261105140000_studio_library_summary 20261106120000_studio_device_onboarding_research 20261118120000_studio_text_subscription 20261118130000_studio_video_transcription 20261118160000_studio_knowledge_outline 20261118170000_studio_script_templates 20261118180000_studio_video_template_extraction 20261118190000_studio_youtube_mac_search 20261119100000_studio_youtube_egress_search 20261119120000_studio_related_search_ranking 20261119140000_studio_source_assistant 20261119170000_studio_knowledge_review_curation 20261119180000_studio_knowledge_batch_retry 20261120120000_studio_staged_creation 20261120120001_ai_route_chain 20261120120002_crm_ai_route_budget 20261120120003_studio_device_ai_routes 20261121120000_studio_agent_conversation 20261122120000_studio_agent_length 20261123120000_studio_agent_guidance 20261124120000_studio_agent_correction 20261125120000_studio_agent_research 20261126100000_studio_video_assembly 20261127100000_studio_voices 20261128100000_studio_edit_loop 20261130100000_studio_voices_studio 20261201120000_studio_agent_evidence_choice 20261203100000_studio_character_sheet 20261207183742_studio_bin 20261214100000_studio_source_details 20261215100000_studio_import_knowledge 20261218100000_studio_knowledge_base 20261218110000_studio_knowledge_curator 20261218120000_studio_knowledge_synthesis 20261218130000_studio_knowledge_watches 20261218135000_studio_knowledge_topic_rename 20261218140000_studio_knowledge_consumers 20261218150000_studio_knowledge_discovery; do
 "${routing_psql[@]}" --file="prisma/migrations/$migration/migration.sql" >>"$routing_test_dir/setup.log"
done
test_reply_setup() {
  # Use the platform access tables without backfilling the abbreviated CRM fixture.
  sed -n '/^CREATE TABLE access_policy (/,/^-- Snapshot existing/p' prisma/migrations/20261224080000_platform_access/migration.sql | "${routing_psql[@]}" --dbname="$1"
  "${routing_psql[@]}" --dbname="$1" --single-transaction \
    --file=prisma/migrations/20261231120000_conversation_reply_device/migration.sql \
    --file=prisma/migrations/20261231133000_reviewed_mac_reply/migration.sql \
    --file=prisma/migrations/20261231140000_reply_setup_access/migration.sql
  "${routing_psql[@]}" --dbname="$1" --file=studio/tests/reply-device-assertions.sql
  node_modules/.bin/tsx --test lib/studio/reply-device.test.ts lib/studio/companion/reply-setup.test.ts
}
if [[ "${1:-}" == --reply-setup || "${1:-}" == --model-selection ]]; then
  # Apply the scheduler's prerequisites without starting unrelated suites or live acceptance.
  "${routing_psql[@]}" --command='CREATE TABLE public.settings_documents(scope_type text,scope_id text,domain text,payload jsonb,version int);
    CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector'
  for migration in prisma/migrations/{20261211100000,20261213100000,20261217100000}_studio_*/migration.sql \
      prisma/migrations/20261218{1[6-9],[2-5]}*_studio_*/migration.sql \
      prisma/migrations/20261219{1[0-2],20}*_studio_*/migration.sql; do
    "${routing_psql[@]}" --file="$migration" >>"$routing_test_dir/setup.log"
  done
  for migration in prisma/migrations/202612192{0,[1-3],4[0-7]}*_knowledge_v2_*/migration.sql; do
    "${routing_psql[@]}" --single-transaction --file="$migration" >>"$routing_test_dir/setup.log"
  done
  if [[ "$1" == --model-selection ]]; then
    # Exercise the final route function, including the later video and reply changes.
    for migration in prisma/migrations/202612192{4[89],[56],7[0-6]}*/migration.sql \
        prisma/migrations/20261218610000_studio_slide_occurrences/migration.sql \
        prisma/migrations/202612192{7[7-9],8,9[0-3]}*/migration.sql; do
      case "$migration" in
        *platform_*|*studio_schedule_location_time_zone*) continue ;;
        *knowledge_v2_website_publication*) "${routing_psql[@]}" --file=studio/tests/knowledge-phase7-website-fixture.sql ;;
      esac
      "${routing_psql[@]}" --single-transaction --file="$migration" >>"$routing_test_dir/setup.log"
    done
    test_reply_setup postgres
    "${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261231150000_ai_model_admission/migration.sql
    "${routing_psql[@]}" --file=studio/tests/knowledge-agent-fixture-functions.sql --file=studio/tests/model-selection-assertions.sql
    exit 0
  fi
  test_reply_setup postgres
  shift
  env -i PATH="$PATH" HOME="$HOME" TMPDIR=/tmp NODE_ENV=test REPLY_SOCKET="$routing_test_dir/socket" \
    node_modules/.bin/tsx studio/tests/reply-setup-journey.ts "$@"
  exit 0
fi
"${routing_psql[@]}" --file=studio/tests/text-provider-assertions.sql --file=studio/tests/knowledge-outline-assertions.sql \
  --file=studio/tests/video-transcription-assertions.sql --file=studio/tests/video-template-assertions.sql --file=studio/tests/source-assist-assertions.sql --file=studio/tests/knowledge-curation-assertions.sql --file=studio/tests/knowledge-batch-retry-assertions.sql --file=studio/tests/ai-route-chain-assertions.sql --file=lib/ai/crm-route-budget.test.sql --file=studio/tests/staged-creation-assertions.sql --file=studio/tests/device-ai-route-assertions.sql --file=studio/tests/studio-agent-assertions.sql --file=studio/tests/import-knowledge-assertions.sql --file=studio/tests/knowledge-synthesis-assertions.sql --file=studio/tests/knowledge-curator-fixture.sql --file=studio/tests/knowledge-watches-assertions.sql --file=studio/tests/knowledge-consumers-assertions.sql --file=studio/tests/knowledge-discovery-assertions.sql \
  --file=prisma/migrations/20261218160000_studio_content_knowledge/migration.sql --file=studio/tests/knowledge-content-assertions.sql \
  --file=prisma/migrations/20261218170000_studio_knowledge_chat/migration.sql \
  --file=prisma/migrations/20261218180000_studio_knowledge_conversations/migration.sql \
  --file=prisma/migrations/20261218185000_studio_knowledge_conversation_path_check/migration.sql --file=prisma/migrations/20261218190000_studio_knowledge_review_flow/migration.sql --file=studio/tests/knowledge-conversations-assertions.sql --file=prisma/migrations/20261218191000_studio_knowledge_triage_mac/migration.sql --file=studio/tests/knowledge-triage-mac-assertions.sql --file=prisma/migrations/20261218200000_studio_knowledge_background_triage/migration.sql --file=studio/tests/knowledge-background-triage-assertions.sql --file=prisma/migrations/20261218210000_studio_living_code/migration.sql --file=studio/tests/knowledge-code-assertions.sql \
  --file=prisma/migrations/20261218220000_studio_whole_conversations/migration.sql --file=studio/tests/knowledge-whole-conversations-assertions.sql \
  --file=prisma/migrations/20261218230000_studio_code_result_size/migration.sql --file=studio/tests/knowledge-code-result-size-assertions.sql \
  --file=prisma/migrations/20261218240000_studio_knowledge_feature_cards/migration.sql --file=studio/tests/knowledge-feature-card-assertions.sql \
  --command="BEGIN" --file=prisma/migrations/20261218250000_studio_knowledge_local_project/migration.sql --command="COMMIT" \
  --file=studio/tests/knowledge-local-project-assertions.sql \
  --file=prisma/migrations/20261218260000_studio_knowledge_learn_project/migration.sql \
  --file=prisma/migrations/20261218270000_studio_knowledge_topic_structure/migration.sql \
  --file=studio/tests/knowledge-learn-project-assertions.sql \
  --file=studio/tests/knowledge-topic-structure-assertions.sql \
  --file=prisma/migrations/20261218280000_studio_knowledge_discrepancies/migration.sql \
  --file=studio/tests/knowledge-discrepancy-assertions.sql \
  --file=prisma/migrations/20261218290000_studio_knowledge_reading_levels/migration.sql \
  --file=studio/tests/knowledge-reading-levels-assertions.sql \
  --file=prisma/migrations/20261218300000_studio_knowledge_levels_normalisation/migration.sql \
  --file=prisma/migrations/20261218310000_studio_knowledge_levels_fidelity_scope/migration.sql \
  --file=studio/tests/knowledge-levels-normalisation-assertions.sql \
  --file=prisma/migrations/20261218320000_studio_knowledge_reading_level_citations/migration.sql \
  --file=prisma/migrations/20261218330000_studio_knowledge_levels_fidelity_labels/migration.sql \
  --file=studio/tests/knowledge-levels-fidelity-labels-assertions.sql \
  --file=studio/tests/knowledge-reading-level-citations-assertions.sql \
  --file=studio/tests/knowledge-curator-assertions.sql \
  --file=prisma/migrations/20261218340000_studio_knowledge_inline_updates/migration.sql \
  --file=studio/tests/knowledge-inline-updates-assertions.sql \
  --file=prisma/migrations/20261219125000_studio_knowledge_cascade_batches/migration.sql \
  --file=studio/tests/knowledge-cascade-batch-assertions.sql \
  --file=prisma/migrations/20261218350000_studio_owner_knowledge/migration.sql \
  --file=studio/tests/knowledge-owner-statement-assertions.sql \
  --file=prisma/migrations/20261218360000_studio_conversation_learning/migration.sql \
  --file=prisma/migrations/20261218370000_studio_subject_chat_tool_scope/migration.sql \
  --file=prisma/migrations/20261218380000_studio_explicit_thread_learning/migration.sql \
  --file=studio/tests/knowledge-conversation-learning-assertions.sql \
  --file=studio/tests/knowledge-subject-chat-v10-assertions.sql \
  --file=prisma/migrations/20261218390000_studio_update_precision/migration.sql \
  --file=studio/tests/knowledge-update-precision-assertions.sql \
  --file=prisma/migrations/20261218400000_studio_knowledge_agent_pilot/migration.sql \
  --file=prisma/migrations/20261218410000_studio_knowledge_agent_duplicate_guard/migration.sql \
  --file=prisma/migrations/20261218420000_studio_knowledge_agent_conversations/migration.sql \
  --file=prisma/migrations/20261218430000_studio_knowledge_review_levels/migration.sql \
  --file=prisma/migrations/20261218450000_studio_knowledge_update_discussion/migration.sql \
  --file=prisma/migrations/20261218490000_studio_knowledge_search_ranking/migration.sql \
  --file=prisma/migrations/20261218500000_studio_knowledge_search_no_synonyms/migration.sql \
  --file=prisma/migrations/20261218460000_studio_knowledge_shared_reader/migration.sql \
  --file=studio/tests/knowledge-shared-reader-assertions.sql \
  --file=prisma/migrations/20261218470000_studio_knowledge_single_chat/migration.sql \
  --file=studio/tests/knowledge-agent-fixture.sql \
  --file=studio/tests/knowledge-thread-agent-fixture.sql \
  --file=studio/tests/knowledge-evidence-store-seed.sql
"${routing_psql[@]}" --quiet --file=prisma/migrations/20261218440000_studio_remove_knowledge_public_draft/migration.sql
"${routing_psql[@]}" --file=prisma/migrations/20261218510000_studio_knowledge_evidence_store/migration.sql --file=studio/tests/knowledge-evidence-store-assertions.sql --file=studio/tests/knowledge-evidence-store-agent.sql  --file=prisma/migrations/20261218520000_studio_knowledge_agent_setup/migration.sql --file=prisma/migrations/20261218530000_studio_knowledge_agent_learn_project/migration.sql --file=studio/tests/knowledge-agent-learn-project-assertions.sql \
  --file=prisma/migrations/20261218540000_studio_retire_ask_knowledge_contract/migration.sql --file=studio/tests/knowledge-retire-ask-contract-assertions.sql \
  --file=prisma/migrations/20261218550000_studio_knowledge_agent_source_updates/migration.sql --file=studio/tests/knowledge-agent-source-update-assertions.sql \
  --file=prisma/migrations/20261218551000_studio_knowledge_agent_web_sources/migration.sql --file=studio/tests/knowledge-agent-web-update-assertions.sql \
  --file=prisma/migrations/20261218552000_studio_knowledge_agent_all_conversation_watches/migration.sql --file=studio/tests/knowledge-agent-conversation-watch-assertions.sql \
  --file=prisma/migrations/20261218560000_studio_retire_old_knowledge_pipeline/migration.sql --file=prisma/migrations/20261218561000_studio_drop_old_knowledge_pipeline_objects/migration.sql --file=studio/tests/knowledge-retire-old-pipeline-assertions.sql
for migration in 20261211100000_studio_video_progress 20261213100000_studio_source_page 20261217100000_studio_video_slides_redo \
  20261218570000_studio_import_steps_and_priority 20261218580000_studio_import_latency 20261218580000_studio_redo_saved_slides \
  20261219200000_studio_import_knowledge_agent 20261219201000_studio_import_knowledge_overlap \
  20261219202000_studio_import_knowledge_notifications 20261219203000_studio_companion_recovery \
  20261219100000_studio_library_bin 20261219120000_studio_bin_delete_forever; do
  "${routing_psql[@]}" --file="prisma/migrations/$migration/migration.sql" >>"$routing_test_dir/setup.log"
done
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219204000_knowledge_v2_statements/migration.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219205000_knowledge_v2_baseline_reader/migration.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219210000_knowledge_v2_revision_reading_levels/migration.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219211000_knowledge_v2_quote_anchors/migration.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219212000_knowledge_v2_paste_submissions/migration.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219213000_knowledge_v2_paste_sections/migration.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-paste-assertions.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219214000_knowledge_v2_paste_proposals/migration.sql
"${routing_psql[@]}" --set=knowledge_v2_proposals="$(cat lib/studio/knowledge-eval/phase1-eval.fixture.json)" --file=studio/tests/knowledge-agent-source-update-assertions.sql
"${routing_psql[@]}" --set=knowledge_v2_baseline=1 --file=studio/tests/knowledge-shared-reader-assertions.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-quote-anchor-assertions.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219215000_knowledge_v2_atomic_apply/migration.sql
"${routing_psql[@]}" --set=knowledge_v2_proposals="$(cat lib/studio/knowledge-eval/phase1-eval.fixture.json)" --file=studio/tests/knowledge-atomic-apply-assertions.sql
bash studio/tests/knowledge-atomic-apply-concurrency.sh "$routing_test_dir/socket" "$routing_test_dir"
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219216000_knowledge_v2_autonomy_admission/migration.sql
"${routing_psql[@]}" --set=knowledge_v2_proposals="$(cat lib/studio/knowledge-eval/phase1-eval.fixture.json)" --file=studio/tests/knowledge-autonomy-admission-assertions.sql
"${routing_psql[@]}" --set=knowledge_v2=1 --file=studio/tests/knowledge-base-assertions.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-review-levels-assertions.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-reader-baseline-fixture.sql
STUDIO_TEST_CURATION=1 STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/postgres?host=$routing_test_dir/socket" npx tsx --test lib/studio/db.db.test.ts
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/postgres?host=$routing_test_dir/socket" npx tsx --experimental-test-module-mocks --test lib/studio/knowledge-local-project.db.test.ts lib/studio/knowledge-triage-background.test.ts
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/postgres?host=$routing_test_dir/socket" npx tsx --experimental-test-module-mocks --test --test-skip-pattern='subject settings identify accepted sources' lib/studio/knowledge-intake.db.test.ts
npx tsx --test lib/studio/knowledge-reading-levels-policy.test.ts lib/studio/knowledge-text-diff.test.ts lib/ai/knowledge-agent-admission.test.ts lib/ai/routing.test.ts lib/studio/knowledge-analysis-route-policy.test.ts
if [[ "${STUDIO_KB_AGENT_LIVE:-}" == 1 ]]; then
  STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/postgres?host=$routing_test_dir/socket" npx tsx studio/tests/knowledge-agent-live.ts
fi
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219217000_knowledge_v2_active_readers/migration.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-active-readers-assertions.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219218000_knowledge_v2_subject_outline/migration.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-agent-setup-assertions.sql
"${routing_psql[@]}" --single-transaction --file=prisma/migrations/20261219219000_knowledge_v2_owner_authority_paste_reads/migration.sql
"${routing_psql[@]}" --file=studio/tests/knowledge-owner-authority-assertions.sql
"${routing_psql[@]}" --command='CREATE DATABASE knowledge_pre_phase2 TEMPLATE postgres'
"${routing_psql[@]}" --dbname=knowledge_pre_phase2 --command="
  CREATE TABLE public._prisma_migrations(migration_name text, finished_at timestamptz);
  INSERT INTO public._prisma_migrations VALUES('20261028100000_studio_schema',now());"
"${routing_psql[@]}" --file=studio/tests/knowledge-lexical-projection-assertions.sql
"${routing_psql[@]}" --set=phase2_retrieval="$(cat lib/studio/knowledge-eval/phase2-retrieval.fixture.json)" --file=studio/tests/knowledge-phase2-retrieval-fixture.sql
DIRECT_URL="postgresql://studio_test@localhost:55439/postgres?host=$routing_test_dir/socket" npx tsx scripts/knowledge-search-quality.ts phase2
embedding_migration=prisma/migrations/20261219221000_knowledge_v2_embedding_index/migration.sql
if "${routing_psql[@]}" --set=VERBOSITY=verbose --file="$embedding_migration" >"$routing_test_dir/embedding-preflight.log" 2>&1; then
  echo 'Embedding migration accepted a database without pgvector.'
  exit 1
fi
rg -q '0A000: (pgvector is unavailable|Install the available pgvector extension)' "$routing_test_dir/embedding-preflight.log"
"${routing_psql[@]}" --command='CREATE SCHEMA test_vector; CREATE EXTENSION vector WITH SCHEMA test_vector'
"${routing_psql[@]}" --file="$embedding_migration"
"${routing_psql[@]}" --command="CREATE DATABASE knowledge_batch_b TEMPLATE postgres"
"${routing_psql[@]}" --file=studio/tests/knowledge-embedding-index-assertions.sql
bash studio/tests/knowledge-embedding-generation-race.sh "$routing_test_dir/socket" "$routing_test_dir"
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219222000_knowledge_v2_embedding_route/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219223000_knowledge_v2_embedding_reindex/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-embedding-reindex-assertions.sql
npx tsx --test lib/studio/companion/knowledge-embedding.test.ts lib/studio/companion/knowledge-agent.test.ts
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219224000_knowledge_v2_hybrid_reader/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-hybrid-reader-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219225000_knowledge_v2_affected_overviews/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-affected-overviews-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219226000_knowledge_v2_batched_regeneration/migration.sql
npx tsx --experimental-test-module-mocks --test lib/studio/worker/knowledge-synthesis.test.ts
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219227000_knowledge_v2_ai_categories/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-ai-categories-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219228000_knowledge_v2_saved_evidence/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-saved-evidence-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219229000_knowledge_v2_answers/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --set=phase2_retrieval="$(cat lib/studio/knowledge-eval/phase2-retrieval.fixture.json)" --file=studio/tests/knowledge-answer-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219230000_knowledge_v2_attributed_review/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219231000_knowledge_v2_source_registration/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219232000_knowledge_v2_source_retention/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219233000_knowledge_v2_source_bin/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-source-lifecycle-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219234000_knowledge_v2_paste_lifecycle/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-paste-lifecycle-assertions.sql
bash studio/tests/knowledge-paste-lifecycle-race.sh "$routing_test_dir/socket" "$routing_test_dir"
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219110000_studio_library_search/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219235000_knowledge_v2_erasure_ledger/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --single-transaction --file=prisma/migrations/20261219236000_knowledge_v2_erasure_command/migration.sql
"${routing_psql[@]}" --dbname=knowledge_batch_b --file=studio/tests/knowledge-erasure-assertions.sql \
  --file=studio/tests/knowledge-source-lifecycle-assertions.sql --file=studio/tests/knowledge-paste-lifecycle-assertions.sql
"${routing_psql[@]}" --command='CREATE DATABASE knowledge_erasure_storage TEMPLATE knowledge_batch_b'
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219237000_knowledge_v2_erasure_storage/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219238000_knowledge_v2_erasure_clients/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219239000_knowledge_v2_acceptance_fixes/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219240000_knowledge_v2_evidence_precision/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-batched-synthesis-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-phase2-review-assertions.sql >"$routing_test_dir/phase2-review.log" 2>&1 || { cat "$routing_test_dir/phase2-review.log"; exit 1; }
bash studio/tests/knowledge-phase2-review-race.sh "$routing_test_dir/socket" "$routing_test_dir"
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-erasure-client-assertions.sql
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test lib/studio/knowledge-synthesis.db.test.ts
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  STUDIO_TEST_PRE_PHASE2_DATABASE=knowledge_pre_phase2 npx tsx --test studio/tests/knowledge-erasure-storage.test.ts
bash studio/tests/knowledge-paste-lifecycle-race.sh "$routing_test_dir/socket" "$routing_test_dir" privacy
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_batch_b?host=$routing_test_dir/socket" npx tsx --experimental-test-module-mocks --test --test-name-pattern='subject settings identify accepted sources' lib/studio/knowledge-intake.db.test.ts
if [[ "${STUDIO_KB_PHASE2_LOCAL_EVAL:-}" == 1 ]]; then
  DIRECT_URL="postgresql://studio_test@localhost:55439/knowledge_batch_b?host=$routing_test_dir/socket" npx tsx scripts/studio-knowledge/eval-hybrid.ts
fi
if [[ "${STUDIO_KB_PHASE1_LIVE:-}" == 1 ]]; then
  # Phase 1 acceptance steps 1-9 through the real companion handler and the real local CLI (subscription only).
  STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/postgres?host=$routing_test_dir/socket" npx tsx studio/tests/knowledge-phase1-acceptance-live.ts
fi
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-legacy-grant-fixture.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219241000_knowledge_v2_route_permissions/migration.sql
for migration in 20261219242000_knowledge_v2_paid_limits 20261219243000_knowledge_v2_run_limits; do
  "${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file="prisma/migrations/$migration/migration.sql"
done
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219244000_knowledge_v2_recovery/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219245000_knowledge_v2_ollama_pastes/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-legacy-grant-assertions.sql --file=studio/tests/knowledge-route-permission-assertions.sql --file=studio/tests/knowledge-source-authority-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-paid-budget-assertions.sql --file=studio/tests/knowledge-run-budget-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219246000_knowledge_v2_mac_resources/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219247000_knowledge_v2_spending_controls/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-run-budget-assertions.sql
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --test studio/tests/knowledge-recovery.test.ts
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-spending-controls-assertions.sql
bash studio/tests/knowledge-paid-budget-race.sh "$routing_test_dir/socket" "$routing_test_dir"
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219248000_knowledge_v2_source_intake/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219249000_knowledge_v2_external_sources/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219250000_knowledge_v2_import_results/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --set=phase4_server_results=1 --file=studio/tests/knowledge-phase4-source-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --set=phase4_server_results=1 --file=studio/tests/knowledge-phase4-external-sources-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-phase4-server-results-fixture.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219251000_knowledge_v2_project_access/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-project-access-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219252000_knowledge_v2_project_overview/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-project-overview-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219253000_knowledge_v2_project_topics/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-project-topic-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219254000_knowledge_v2_project_continuation/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-project-continuation-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219255000_knowledge_v2_project_ollama/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219256000_knowledge_v2_coding_reader/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219257000_knowledge_v2_topic_identity/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-topic-identity-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219258000_knowledge_v2_paste_conflict/migration.sql
for migration in 20261219259000_knowledge_v2_statement_validity 20261219259500_knowledge_v2_lexical_threshold 20261219260000_knowledge_v2_temporal_reader 20261219261000_knowledge_v2_editorial_preferences; do
  "${routing_psql[@]}" --dbname=knowledge_erasure_storage --file="prisma/migrations/$migration/migration.sql"
done
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219262000_knowledge_v2_effective_consumers/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219263000_knowledge_v2_subject_maintenance/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219264000_knowledge_v2_subject_quality/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219265000_knowledge_v2_maintenance_sections/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219266000_knowledge_v2_subject_creation/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219266700_knowledge_v2_crm_lookup/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-phase7-website-fixture.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=prisma/migrations/20261219267000_knowledge_v2_website_publication/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-phase7-website-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219268000_knowledge_v2_scheduled_conversation_collection/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219269000_knowledge_v2_scheduled_conversation_receipts/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219270000_knowledge_v2_failed_usage/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219271000_knowledge_v2_maintenance_subscription/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219272000_knowledge_subject_bin/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219273000_knowledge_topic_and_library_controls/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219274000_knowledge_subject_owned_files/migration.sql \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219275000_knowledge_subject_work_history/migration.sql \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-subject-bin-assertions.sql \
  --file=studio/tests/knowledge-subject-work-history-assertions.sql \
  --file=studio/tests/knowledge-subject-bin-performance.sql \
  --file=studio/tests/knowledge-topic-and-library-assertions.sql \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
"${routing_psql[@]}" --dbname=knowledge_erasure_storage \
  --file=prisma/migrations/20261219276000_studio_pending_summary_claim/migration.sql \
  --file=studio/tests/library-summary-scheduled-claim-assertions.sql
"${routing_psql[@]}" --command='CREATE DATABASE knowledge_video_allowance TEMPLATE knowledge_erasure_storage'
"${routing_psql[@]}" --dbname=knowledge_video_allowance --file=studio/tests/knowledge-video-allowance-legacy.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction \
  --file=prisma/migrations/20261218610000_studio_slide_occurrences/migration.sql \
  --file=prisma/migrations/20261219277000_knowledge_v2_library_sections/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-library-sections-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction \
  --file=prisma/migrations/20261219278000_studio_transcript_corrections/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/transcript-correction-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction \
  --file=prisma/migrations/20261219279000_knowledge_v2_video_destinations/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-video-destinations-assertions.sql \
  --file=studio/tests/knowledge-library-sections-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --set=explicit_video_destinations=1 \
  --file=studio/tests/knowledge-phase4-external-sources-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction \
  --file=prisma/migrations/20261219280000_studio_transcript_correction_batches/migration.sql
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --set=explicit_video_destinations=1 \
  --file=studio/tests/knowledge-video-destinations-assertions.sql \
  --file=studio/tests/knowledge-phase4-external-sources-assertions.sql \
  --file=studio/tests/knowledge-library-sections-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance --single-transaction \
  --file=prisma/migrations/20261218610000_studio_slide_occurrences/migration.sql \
  --file=prisma/migrations/20261219277000_knowledge_v2_library_sections/migration.sql \
  --file=prisma/migrations/20261219278000_studio_transcript_corrections/migration.sql \
  --file=prisma/migrations/20261219279000_knowledge_v2_video_destinations/migration.sql \
  --file=prisma/migrations/20261219280000_studio_transcript_correction_batches/migration.sql \
  --file=prisma/migrations/20261219281000_knowledge_v2_corrected_video/migration.sql \
  --file=prisma/migrations/20261219282000_knowledge_v2_video_allowance/migration.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance --set=explicit_video_destinations=1 \
  --file=studio/tests/knowledge-video-allowance-assertions.sql \
  --file=studio/tests/knowledge-corrected-video-assertions.sql \
  --file=studio/tests/knowledge-library-sections-assertions.sql
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_video_allowance?host=$routing_test_dir/socket" \
  npx tsx --test studio/tests/knowledge-video-allowance-race.db.test.ts
"${routing_psql[@]}" --dbname=knowledge_video_allowance --single-transaction \
  --file=prisma/migrations/20261219284000_knowledge_library_unlink/migration.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance --file=studio/tests/knowledge-library-unlink-assertions.sql \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
"${routing_psql[@]}" --dbname=knowledge_video_allowance --single-transaction \
  --file=prisma/migrations/20261219286000_studio_transcript_takeaway_claim/migration.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance \
  --file=prisma/migrations/20261219287000_studio_video_synthesis/migration.sql \
  --file=prisma/migrations/20261219288000_studio_video_creation_context/migration.sql \
  --file=studio/tests/knowledge-video-takeaways-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance --single-transaction \
  --file=prisma/migrations/20261219289000_knowledge_v2_remember_video_concept/migration.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance --single-transaction \
  --file=prisma/migrations/20261219290000_studio_video_synthesis_handoff/migration.sql \
  --file=prisma/migrations/20261219291000_studio_creator_memory/migration.sql \
  --file=prisma/migrations/20261219292000_studio_video_research/migration.sql \
  --file=prisma/migrations/20261219293000_studio_verified_video_context/migration.sql \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
test_reply_setup knowledge_video_allowance
"${routing_psql[@]}" --dbname=knowledge_video_allowance --single-transaction --file=prisma/migrations/20261231150000_ai_model_admission/migration.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance --file=studio/tests/model-selection-assertions.sql
"${routing_psql[@]}" --dbname=knowledge_video_allowance \
  --file=studio/tests/video-synthesis-assertions.sql \
  --file=studio/tests/video-remember-assertions.sql \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_video_allowance?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test studio/tests/knowledge-video-takeaways.db.test.ts
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_video_allowance?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test studio/tests/knowledge-library-source-readers.db.test.ts \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
"${routing_psql[@]}" --command='CREATE DATABASE knowledge_correction_batches TEMPLATE knowledge_erasure_storage'
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_correction_batches?host=$routing_test_dir/socket" \
  npx tsx --test studio/tests/transcript-correction-batches.db.test.ts
bash studio/tests/knowledge-video-destination-race.sh "$routing_test_dir/socket" "$routing_test_dir"
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test studio/tests/knowledge-phase4-server-results.test.ts studio/tests/knowledge-video-destination-search.db.test.ts
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test lib/studio/knowledge-home-search.db.test.ts \
  2>&1 | sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g'
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --single-transaction --file=prisma/migrations/20261219295000_knowledge_watch_collectors/migration.sql
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --test studio/tests/knowledge-conversation-watch.db.test.ts
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-phase6-conflict-assertions.sql \
  --file=studio/tests/knowledge-phase6-validity-assertions.sql \
  --file=studio/tests/knowledge-phase6-editorial-assertions.sql \
  --file=studio/tests/knowledge-phase6-maintenance-assertions.sql \
  --file=studio/tests/knowledge-phase6-maintenance-sections-assertions.sql \
  --file=studio/tests/knowledge-phase6-quality-source-assertions.sql \
  --file=studio/tests/knowledge-phase7-subject-creation-assertions.sql \
  --file=studio/tests/knowledge-phase7-crm-lookup-assertions.sql \
  --file=studio/tests/knowledge-project-ollama-assertions.sql
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test studio/tests/knowledge-coding-reader.test.ts studio/tests/knowledge-coding-eval.test.ts lib/studio/knowledge-active-outline.db.test.ts lib/studio/companion/knowledge-maintenance.test.ts
"${routing_psql[@]}" --dbname=knowledge_erasure_storage --file=studio/tests/knowledge-subject-review-fixture.sql
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_erasure_storage?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test studio/tests/knowledge-subject-review.test.ts
# The agent suite seeds legacy Insights and copies them into Statements on the disposable database.
"${routing_psql[@]}" --dbname=knowledge_video_allowance --command="CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS 'SELECT false';"
STUDIO_TEST_DATABASE_URL="postgresql://studio_test@localhost:55439/knowledge_video_allowance?host=$routing_test_dir/socket" \
  npx tsx --experimental-test-module-mocks --test lib/studio/agent.db.test.ts
npx tsx --test lib/studio/subject-creation.test.ts lib/crm/knowledge-lookup.test.ts lib/website/knowledge-publication.test.tsx
echo 'Studio AI routing disposable database tests passed.'
