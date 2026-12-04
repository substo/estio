#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -z "${DIRECT_URL:-}" && -r .env.prod ]]; then
  set -a
  source ./.env.prod 2>/dev/null
  set +a
fi
: "${DIRECT_URL:?Set DIRECT_URL or provide .env.prod}"
redact() { sed -E 's#postgres(ql)?://[^[:space:]]+#[redacted]#g'; }
psql -d "$DIRECT_URL" -X -qAt -v ON_ERROR_STOP=1 -v location="${STUDIO_SUBSTO_LOCATION_ID:-}" >/dev/null 2> >(redact >&2) <<'SQL'
SELECT set_config('studio.pilot_location',:'location',false);
DO $$
DECLARE target text; matches integer;
BEGIN
 SELECT min(t.location_id),count(DISTINCT t.location_id) INTO target,matches
 FROM studio.studio_knowledge_topics t JOIN public."Location" l ON l.id=t.location_id AND l."authRealm"='substo'
 WHERE t.subject_id=t.id AND lower(t.payload->>'name')='substo'
 AND (current_setting('studio.pilot_location')='' OR t.location_id=current_setting('studio.pilot_location'));
 IF matches<>1 THEN RAISE EXCEPTION 'Expected exactly one Substo Location with the Substo subject. Set STUDIO_SUBSTO_LOCATION_ID.'; END IF;
 INSERT INTO studio.studio_knowledge_agent_locations(location_id) VALUES(target) ON CONFLICT DO NOTHING;
END $$;
SQL
echo 'Substo Knowledge agent pilot enabled.'
