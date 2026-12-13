#!/usr/bin/env bash
# Read-only database export. Credentials belong in a private pg_service.conf.
set -euo pipefail
if [[ $# != 2 || ! "$1" =~ ^[a-zA-Z0-9_-]+$ || "$2" != /* ]]; then
  echo 'Usage: bash scripts/backup-unified-database.sh SERVICE /absolute/new-backup-directory' >&2
  exit 1
fi
for tool in pg_dump pg_restore shasum; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done
repo_dir=$(cd "$(dirname "$0")/.." && pwd)
umask 077
# Refuse reuse so an earlier verified recovery point cannot be overwritten.
mkdir "$2"
cd "$2"
export_started_at=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
# No --schema filter: public, studio, functions, migration ledger and other
# application schemas must be captured in the same consistent snapshot.
pg_dump --format=custom --file=database.dump \
  --exclude-table-data=studio.studio_knowledge_erasure_ready "service=$1"
pg_restore --list database.dump > database.toc
for schema in public studio; do
  # PostgreSQL can omit the default public schema's CREATE entry.
  if ! grep -Eq " (SCHEMA - ${schema} |TABLE ${schema} )" database.toc; then
    echo "Incomplete unified backup: missing ${schema} schema; retain for diagnosis only" >&2
    exit 1
  fi
done
# Decode the complete archive, not just its table of contents. No restore runs.
pg_restore --file=/dev/null database.dump
files=(database.dump database.toc)
if grep -Eq ' TABLE studio studio_knowledge_erasure_ready ' database.toc; then
  PGSERVICE="$1" ESTIO_ERASURE_BACKUP_STARTED_AT="$export_started_at" "$repo_dir/node_modules/.bin/tsx" "$repo_dir/scripts/knowledge-erasure-journal.ts" check > erasure-watermark.json
  files+=(erasure-watermark.json)
fi
shasum -a 256 "${files[@]}" > SHA256SUMS
printf '%s\n' 'Unified database archive decoded and checksummed. Restore drill still required.'
