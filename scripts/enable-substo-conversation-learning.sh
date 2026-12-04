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
db() { psql -d "$DIRECT_URL" -X -qAt -v ON_ERROR_STOP=1 "$@" 2> >(redact >&2); }

# Seed only the existing automatic watch for the Substo subject. Explicit thread requests keep their own positions.
target=$(db -v location="${STUDIO_SUBSTO_LOCATION_ID:-}" <<'SQL'
SELECT jsonb_build_object('id',w.id,'locationId',w.location_id,'repoPath',w.target->'repoPath',
  'agents',w.target->'agents','enabledAlready',w.target ? '_conversationBaseline')
FROM studio.studio_knowledge_watches w JOIN studio.studio_knowledge_topics t
  ON t.location_id=w.location_id AND t.id=w.subject_id
WHERE w.source_type='agent_conversations' AND NOT w.target ? '_learning'
 AND t.id=t.subject_id AND lower(t.payload->>'name')='substo' AND w.target#>>'{_watch,app}'='substo'
 AND (:'location'='' OR w.location_id=:'location');
SQL
)
if [[ -z "$target" || "$target" == *$'\n'* ]]; then
  echo 'Expected exactly one Substo conversation watch. Set STUDIO_SUBSTO_LOCATION_ID if there are multiple Locations.' >&2
  exit 1
fi
if [[ "$(jq -r '.enabledAlready' <<< "$target")" == false ]]; then
  baseline=$(STUDIO_BASELINE_TARGET="$target" ./node_modules/.bin/tsx scripts/substo-conversation-baseline.ts 2> >(redact >&2))
else
  baseline=null
fi
db -v target="$target" -v baseline="$baseline" -v revision="$(git rev-parse HEAD)" <<'SQL'
SELECT studio.studio_enable_substo_conversation_learning((:'target'::jsonb->>'id')::uuid,
  :'target'::jsonb->>'locationId', :'baseline'::jsonb, :'revision');
SQL
