#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for pg in /opt/homebrew/opt/postgresql@17/bin /usr/lib/postgresql/17/bin; do [ ! -x "$pg/initdb" ] || PATH="$pg:$PATH"; done
[[ "$(pg_ctl --version)" == *" 17."* ]]
for binary in initdb pg_ctl psql; do command -v "$binary" >/dev/null; done
routing_test_dir=$(mktemp -d "${TMPDIR:-/tmp}/estio-studio-test.XXXXXX")
cleanup() { pg_ctl -D "$routing_test_dir/db" -m immediate -w stop >/dev/null 2>&1 || true; rm -rf "$routing_test_dir"; }
trap cleanup EXIT
initdb -D "$routing_test_dir/db" --username=studio_test --no-locale --encoding=UTF8 --auth=trust >"$routing_test_dir/init.log"
mkdir "$routing_test_dir/socket"
pg_ctl -D "$routing_test_dir/db" -l "$routing_test_dir/server.log" -o "-k $routing_test_dir/socket -h '' -p 55439" -w start >/dev/null
routing_psql=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql --no-psqlrc --host="$routing_test_dir/socket" --port=55439 --username=studio_test --dbname=postgres --set=ON_ERROR_STOP=1)
"${routing_psql[@]}" --file=studio/tests/crm-fixture.sql --file=prisma/migrations/20261028100000_studio_schema/migration.sql --file=studio/tests/crm-fixture-writes.sql >"$routing_test_dir/setup.log"
for migration in 20261028190000_brand_profile 20261105100000_studio_ai_key_from_settings 20261105140000_studio_library_summary 20261106120000_studio_device_onboarding_research 20261118120000_studio_text_subscription 20261118130000_studio_video_transcription 20261118160000_studio_knowledge_outline 20261118170000_studio_script_templates 20261118180000_studio_video_template_extraction 20261118190000_studio_youtube_mac_search 20261119100000_studio_youtube_egress_search 20261119120000_studio_related_search_ranking 20261119140000_studio_source_assistant 20261119170000_studio_knowledge_review_curation 20261119180000_studio_knowledge_batch_retry 20261120120000_studio_staged_creation 20261120120001_ai_route_chain 20261120120002_crm_ai_route_budget 20261120120003_studio_device_ai_routes 20261121120000_studio_agent_conversation 20261122120000_studio_agent_length 20261123120000_studio_agent_guidance 20261124120000_studio_agent_correction 20261125120000_studio_agent_research 20261126100000_studio_video_assembly 20261127100000_studio_voices 20261128100000_studio_edit_loop 20261130100000_studio_voices_studio 20261201120000_studio_agent_evidence_choice 20261201130000_studio_workspace_timeline 20261203100000_studio_character_sheet 20261207183742_studio_bin 20261214100000_studio_source_details 20261215100000_studio_import_knowledge 20261218100000_studio_knowledge_base 20261218110000_studio_knowledge_curator 20261218120000_studio_knowledge_synthesis 20261218130000_studio_knowledge_watches 20261218135000_studio_knowledge_topic_rename 20261218140000_studio_knowledge_consumers 20261218150000_studio_knowledge_discovery; do
 "${routing_psql[@]}" --file="prisma/migrations/$migration/migration.sql" >>"$routing_test_dir/setup.log"
done
"${routing_psql[@]}" --file=prisma/migrations/20270102170000_studio_voice_enhancement/migration.sql --file=prisma/migrations/20270102193000_studio_take_preview/migration.sql --file=prisma/migrations/20270102200000_studio_open_editor/migration.sql --file=studio/tests/voice-takes-assertions.sql
# The same lease handler must still return short generated voice samples.
"${routing_psql[@]}" --file=studio/tests/voices-studio-assertions.sql
"${routing_psql[@]}" --file=studio/tests/open-editor-assertions.sql
