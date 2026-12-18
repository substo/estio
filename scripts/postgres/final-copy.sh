#!/usr/bin/env bash
# Called only from the lock-holding maintenance session in freeze.sql.
set -euo pipefail
umask 077
P=/root/.config/estio/postgres
export PGSERVICEFILE=$P/services
archive=$P/final-export
test -f /home/martin/.deploy-state/postgres-claims-held
test ! -e /home/martin/.deploy-state/studio-hetzner-ready.json
test ! -e "$archive"
test "$(readlink -f /home/martin/estio-app)" = /home/martin/estio-app-green
cd /home/martin/estio-app
bash scripts/backup-unified-database.sh original "$archive"
psql -XwqAt -v ON_ERROR_STOP=1 "service=original" <<'SQL' > "$archive/service-functions.tsv"
SET search_path=pg_catalog;
COPY (SELECT oid::regprocedure::text FROM pg_proc WHERE pronamespace='studio'::regnamespace
  AND prokind='f' AND has_function_privilege('service_role',oid,'execute') ORDER BY 1) TO STDOUT;
SQL
(cd "$archive" && sha256sum service-functions.tsv >> SHA256SUMS)
bash "$P/backup-offsite.sh" --upload-existing "$archive" > "$P/final.json"
bash "$P/restore.sh" estio "$archive" >"$P/restore-final.log" 2>&1
node --env-file="$P/runtime.env" "$P/verify-move.cjs"
