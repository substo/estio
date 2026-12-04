#!/usr/bin/env bash
# Idempotent. Run after the levels-normalisation migration and Companion 38 are live (the Mac must be ready).
# Display formats change; existing data is re-normalised: few categories, then every level regenerated from the current full text.
set +x
set -euo pipefail

subject_id=${1:-cbcf2d69-a8bc-480d-8c34-8b0088be7364}
psql=/opt/homebrew/opt/postgresql@17/bin/psql
set -a
source "$HOME/Projects/Estio-release/.env.prod" 2> >(sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g' >&2)
set +a
: "${DIRECT_URL:?Production DIRECT_URL is missing}"

"$psql" -d "$DIRECT_URL" --no-psqlrc --set ON_ERROR_STOP=1 --set "subject=$subject_id" \
  2> >(sed -E 's#postgres(ql)?://[^ ]+#[redacted]#g' >&2) <<'SQL'
CREATE TEMP TABLE normalise_scope AS
 SELECT t.location_id,t.id AS subject_id,
   CASE WHEN count(DISTINCT i.payload->>'created_by_clerk_user_id')=1 THEN min(i.payload->>'created_by_clerk_user_id') END AS actor
 FROM studio.studio_knowledge_topics t
 JOIN studio.studio_knowledge_insights i ON i.location_id=t.location_id AND i.subject_id=t.id
 WHERE t.id=:'subject'::uuid AND t.subject_id=t.id AND i.status='approved' AND i.superseded_by IS NULL
   AND i.payload->>'origin'='owner_authored' AND i.payload->>'created_by_clerk_user_id' IS NOT NULL
 GROUP BY t.location_id,t.id;
DO $$
BEGIN
 IF (SELECT count(*) FROM normalise_scope WHERE actor IS NOT NULL)<>1 THEN
   RAISE EXCEPTION 'The subject does not resolve to one owner author';
 END IF;
END $$;

SELECT studio.studio_consolidate_knowledge_categories(s.location_id,'substo',s.actor,
  md5('knowledge-normalise-categories:'||s.subject_id)::uuid,s.subject_id) AS categories FROM normalise_scope s;

-- A fixed request id makes the reset happen once; later runs only queue what is still waiting.
SELECT studio.studio_regenerate_reading_levels(s.location_id,'substo',s.actor,
  md5('knowledge-normalise-levels:'||s.subject_id)::uuid,s.subject_id) AS regenerated FROM normalise_scope s;

CREATE TEMP TABLE normalise_outcome AS
SELECT studio.studio_queue_reading_levels(s.location_id,'substo',s.actor,gen_random_uuid(),l.target_kind,l.target_id,NULL,false)->>'outcome' AS outcome
FROM normalise_scope s JOIN studio.studio_knowledge_reading_levels l ON l.location_id=s.location_id AND l.regenerate
  AND l.state='derive';
SELECT outcome,count(*) FROM normalise_outcome GROUP BY outcome ORDER BY outcome;
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM normalise_outcome WHERE outcome NOT IN ('current','queued')) THEN
   RAISE EXCEPTION 'Some levels are not queued. Check Mac readiness, then rerun.';
 END IF;
END $$;
SQL
