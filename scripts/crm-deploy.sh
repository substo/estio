#!/usr/bin/env bash
# Run only inside the guarded remote operation. PM2 owns Node directly so
# SIGINT reaches BullMQ and the ready PID is the process that owns the queues.
set -euo pipefail
operation=$1
root=$2
case "${root##*/}" in
    estio-app-blue) name=estio-crm-blue ;;
    estio-app-green) name=estio-crm-green ;;
    *) exit 2 ;;
esac
wait_for_state() {
    local expected=$1 attempts=$2 pid status
    for ((i=0; i<attempts; i++)); do
        pid=$(pm2 pid "$name")
        if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && [[ -f "$root/.next/crm-state" ]] &&
            read -r owner status < "$root/.next/crm-state" && [[ "$owner $status" == "$pid $expected" ]] &&
            [[ $(stat -c %Y "$root/.next/crm-state") -ge $(($(date +%s)-5)) ]]; then
            return 0
        fi
        sleep 1
    done
    echo "$name did not confirm $expected" >&2
    return 1
}
case "$operation" in
    stage)
        cd "$root"
        rm -f .next/crm-state
        # The first rollout still has embedded consumers in the previous web build.
        if [[ -n "${3:-}" && ! -f "$3/scripts/start-crm-worker.cjs" ]]; then
            touch .next/legacy-crm
        fi
        NODE_ENV=production PROCESS_ROLE=crm-worker pm2 start "$root/scripts/start-crm-worker.cjs" \
            --interpreter node --name "$name" --cwd "$root" --kill-timeout 180000
        wait_for_state paused 45 ;;
    paused) wait_for_state paused 120 ;;
    active) wait_for_state active 20 ;;
    remove)
        if pm2 describe "$name" >/dev/null 2>&1; then
            wait_for_state paused 20
            pm2 delete "$name"
        fi ;;
    *) exit 2 ;;
esac
