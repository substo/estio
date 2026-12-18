#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/lib/postgresql/17/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C

state=/var/lib/estio-postgres-backup
work=$state/work
config=/root/.config/estio/postgres
service=estio_estio_backup
tag=estio-postgres-backup

log() {
    local level=$1
    shift
    logger -t "$tag" -p "daemon.$level" -- "$*" || printf '%s\n' "$*" >&2
}

if [[ $EUID != 0 ]]; then
    echo 'Run the PostgreSQL backup as root.' >&2
    exit 1
fi

kind=scheduled
drill=false
case $#:${1:-} in
    0:) ;;
    1:--drill) drill=true ;;
    2:--upload-existing)
        archive=${2%/}
        if [[ $archive != /* || -L "$archive" ]] || ! archive=$(realpath -e -- "$archive") ||
            [[ ! -d "$archive" || $archive = "$state" || $archive = "$state/"* ]]; then
            echo 'Use an existing private archive directory outside the backup staging area.' >&2
            exit 2
        fi
        kind=manual
        ;;
    1:--check-age)
        now=$(date +%s)
        last=$(stat -c %Y -- "$state/last-scheduled-success.json" 2>/dev/null || echo 0)
        if (( last == 0 || last > now || now - last > 14 * 3600 )); then
            log err 'Scheduled backup overdue. No verified scheduled receipt in the last 14 hours.'
            exit 1
        fi
        exit 0
        ;;
    *)
        echo 'Usage: backup-offsite.sh [--upload-existing /absolute/archive-directory | --check-age]' >&2
        exit 2
        ;;
esac

install -d -m 0700 -- "$state"
exec 9>"$state/lock"
if ! flock -n 9; then
    log err "Could not acquire the backup lock for the $kind run."
    exit 1
fi

stage=initialization
cleanup() {
    local status=$?
    trap - EXIT
    if ! rm -rf -- "$work"; then
        status=1
        stage='local staging cleanup'
    fi
    if (( status != 0 )); then
        if [[ $stage = drill ]]; then touch "$state/drill-failure"
        elif [[ $kind = scheduled ]]; then touch "$state/last-failure"; fi
        log err "$kind backup failed during $stage (exit $status)."
    fi
    exit "$status"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
rm -rf -- "$work"
mkdir -- "$work"
# Resolve the live symlink once for scripts and dependencies. Read R2 credentials
# from the live path at upload time so a credential rotation can take effect.
script_dir=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_dir=$(cd -- "$script_dir/../.." && pwd)
log info "Starting $kind backup."

if [[ $kind = scheduled ]]; then
    stage='loopback service validation'
    if ! awk -v service="$service" '
        /^[[:space:]]*\[/ {
            active = ($0 ~ ("^[[:space:]]*\\[" service "\\][[:space:]]*$"))
            if (active) sections++
        }
        active && /^[[:space:]]*(host|hostaddr)[[:space:]]*=/ {
            fields = split($0, pair, "=")
            gsub(/[[:space:]]/, "", pair[1])
            sub(/^[[:space:]]+/, "", pair[2]); sub(/[[:space:]]+$/, "", pair[2])
            if (++seen[pair[1]] > 1 || fields != 2 ||
                pair[2] !~ /^(127\.0\.0\.1|::1)$/) exit 1
        }
        END { if (sections != 1 || !seen["host"] && !seen["hostaddr"]) exit 1 }
    ' "$config/services"; then
        echo 'Expected an explicit loopback address in the backup service.' >&2
        exit 1
    fi

    pg_env=(env -i "PATH=$PATH" HOME=/root LC_ALL=C "PGSERVICEFILE=$config/services"
        "PGSERVICE=$service" PGCONNECT_TIMEOUT=10)
    export_dir=$work/unified
    stage='unified database export'
    timeout --kill-after=30s 90m "${pg_env[@]}" /bin/bash "$repo_dir/scripts/backup-unified-database.sh" \
        "$service" "$export_dir" </dev/null

    stage='service function inventory'
    timeout --kill-after=10s 60s "${pg_env[@]}" psql -X -q -w -v ON_ERROR_STOP=1 > "$export_dir/service-functions.tsv" <<'SQL'
BEGIN READ ONLY;
SET LOCAL search_path = pg_catalog;
COPY (
    SELECT oid::regprocedure::text AS signature
    FROM pg_proc
    WHERE pronamespace = 'studio'::regnamespace
      AND prokind = 'f'
      AND has_function_privilege('service_role', oid, 'EXECUTE')
    ORDER BY oid::regprocedure::text COLLATE "C"
) TO STDOUT;
COMMIT;
SQL
    archive=$export_dir
fi

stage='archive validation and encryption'
/bin/bash "$script_dir/backup-archive.sh" "$archive" "$work" "$config/recipient"
if [[ $kind = scheduled && $drill = false ]]; then
    stage='plaintext cleanup'
    rm -rf -- "$export_dir"
fi

stage='R2 upload and ciphertext verification'
# Report retry details to syslog without placing credentials in arguments.
receipt=$(env -i "PATH=$PATH" HOME=/root LC_ALL=C NODE_OPTIONS= node \
    --env-file=/home/martin/estio-app/.env "$script_dir/backup-r2.mjs" \
    "$kind" "$work/backup.tar.age" 2> >(tee >(logger -t "$tag" -p daemon.notice) >&2))

stage='ciphertext cleanup'
rm -- "$work/backup.tar.age" "$work/SHA256SUMS"

if [[ $kind = scheduled ]]; then
    stage='success receipt'
    printf '%s\n' "$receipt" > "$work/receipt.json"
    mv -fT -- "$work/receipt.json" "$state/last-scheduled-success.json"
fi
log info "Verified $kind backup $receipt"
printf '%s\n' "$receipt"

# Only rehearse a completed upload. Never download the recovery identity to the host.
if [[ $drill = true ]]; then
    stage=drill
    timeout --kill-after=90s 30m /bin/bash "$script_dir/restore.sh" estio_drill "$export_dir" >"$state/drill.log" 2>&1
    log info "Isolated database drill passed."
fi
