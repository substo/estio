#!/bin/bash
# Only a fixed presence marker is accepted. No browser input reaches a shell command.
set -euo pipefail
umask 077
state=/var/lib/estio-postgres-backup
cd "$state"
if [[ -f running ]]; then
    # The outer flock excludes a live request. Do not retry an interrupted run blindly.
    mv -fT running last-interrupted
    touch last-failure
fi
[[ -f request && ! -L request ]] || exit 0
mv -T request running
trap 'rm -f -- running' EXIT
# Recheck cooldown here to close the race between the scheduled run and a web request.
now=$(date +%s)
last=$(stat -c %Y last-scheduled-success.json 2>/dev/null || echo 0)
(( now - last >= 3600 )) || exit 0
attempt=$(stat -c %Y requested-at 2>/dev/null || echo 0)
(( now - attempt >= 3600 )) || exit 0
touch requested-at
/usr/bin/timeout --kill-after=30s 4h /bin/bash /home/martin/estio-app/scripts/postgres/backup-offsite.sh >/dev/null
