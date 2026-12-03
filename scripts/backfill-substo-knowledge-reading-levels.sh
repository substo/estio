#!/usr/bin/env bash
# Run on the owner's Mac after the reading-level migration and Companion 37 are live.
set +x
set -euo pipefail

subject_id=cbcf2d69-a8bc-480d-8c34-8b0088be7364
knowledge_id=96432e85-109e-47a4-8323-eda541992a07
ids_path=/tmp/estio-kb-knowledge-takeaway-ids.txt
psql=/opt/homebrew/opt/postgresql@17/bin/psql
if [[ ! -r "$ids_path" ]] || [[ "$(wc -l < "$ids_path" | tr -d '[:space:]')" != 7 ]] ||
  LC_ALL=C grep -Evq '^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' "$ids_path"; then
  printf '%s\n' "Expected seven validated Knowledge takeaway IDs in $ids_path." >&2
  exit 1
fi

set -a
source "$HOME/Projects/Estio-release/.env.prod" 2> >(sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g' >&2)
set +a
: "${DIRECT_URL:?Production DIRECT_URL is missing}"

PGDATABASE="$DIRECT_URL" "$psql" --no-psqlrc --set ON_ERROR_STOP=1 --set "subject=$subject_id" --set "topic=$knowledge_id" \
  2> >(sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g' >&2) <<'SQL'
BEGIN;
CREATE TEMP TABLE verified_owner_takeaways (id uuid PRIMARY KEY) ON COMMIT PRESERVE ROWS;
\copy verified_owner_takeaways FROM '/tmp/estio-kb-knowledge-takeaway-ids.txt'
CREATE TEMP TABLE repair_scope AS
 SELECT t.location_id,t.id AS subject_id,:'topic'::uuid AS topic_id,
   CASE WHEN count(DISTINCT i.payload->>'created_by_clerk_user_id')=1 AND count(*)=7
     AND count(i.payload->>'created_by_clerk_user_id')=7 THEN min(i.payload->>'created_by_clerk_user_id') END AS actor
 FROM studio.studio_knowledge_topics t
 JOIN studio.studio_knowledge_insights i ON i.location_id=t.location_id AND i.subject_id=t.id
 JOIN verified_owner_takeaways source ON source.id=i.id
 WHERE t.id=:'subject'::uuid AND t.subject_id=t.id AND i.status='approved' AND i.superseded_by IS NULL
 GROUP BY t.location_id,t.id;
DO $$
BEGIN
 IF (SELECT count(*) FROM repair_scope WHERE actor IS NOT NULL)<>1 THEN
   RAISE EXCEPTION 'The seven approved takeaways do not resolve to one subject and one author';
 END IF;
END $$;
SELECT count(studio.studio_confirm_learn_owner_takeaway(
  scope.location_id,'substo',scope.actor,md5('knowledge-owner-provenance:'||takeaway.id)::uuid,
  scope.subject_id,scope.topic_id,takeaway.id)) AS confirmed
FROM repair_scope scope CROSS JOIN verified_owner_takeaways takeaway;
COMMIT;

-- Each idempotent command also checks the current approval and owning Location.
CREATE TEMP TABLE backfill_outcome AS
SELECT studio.studio_queue_reading_levels(scope.location_id,'substo',scope.actor,gen_random_uuid(),
 'takeaway',i.id,NULL,true)->>'outcome' AS outcome
FROM repair_scope scope JOIN studio.studio_knowledge_insights i ON i.location_id=scope.location_id AND i.subject_id=scope.subject_id
WHERE i.status='approved' AND i.superseded_by IS NULL AND i.topic_id IS NOT NULL;
SELECT outcome,count(*) FROM backfill_outcome GROUP BY outcome ORDER BY outcome;
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM backfill_outcome WHERE outcome NOT IN ('current','queued')) THEN
   RAISE EXCEPTION 'Some levels are not queued. Check Mac readiness or resolve existing proposals, then rerun.';
 END IF;
END $$;
SQL
