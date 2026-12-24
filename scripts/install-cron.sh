#!/bin/bash
# =============================================================================
# Install Cron Jobs for Estio
# =============================================================================
# Run this script on the production server to set up scheduled tasks.
# Usage: ./scripts/install-cron.sh
# =============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "${SCRIPT_DIR}")"

install_disk_maintenance() (
    set -e
    if [ "$(id -u)" -ne 0 ] || [ ! -x /usr/bin/lsof ] || [ ! -x /usr/bin/flock ]; then
        echo "Disk maintenance requires root, /usr/bin/lsof and /usr/bin/flock." >&2
        exit 1
    fi
    mkdir -p /usr/local/lib/estio
    local_script=$(mktemp /usr/local/lib/estio/.disk-maintenance.XXXXXX)
    cron_file=''
    trap 'rm -f -- "$local_script" "${cron_file:-}"' EXIT
    cron_file=$(mktemp /etc/cron.d/.estio-disk-maintenance.XXXXXX)
    install -m 0644 "${SCRIPT_DIR}/ops/server-disk-maintenance.py" "$local_script"
    printf '%s\n' \
        '*/5 * * * * root /usr/bin/flock -n /run/estio-disk-maintenance.lock /usr/bin/python3 /usr/local/lib/estio/server-disk-maintenance.py' \
        > "$cron_file"
    chmod 0644 "$cron_file"
    mv -fT -- "$local_script" /usr/local/lib/estio/server-disk-maintenance.py
    mv -fT -- "$cron_file" /etc/cron.d/estio-disk-maintenance
)

if [ "${1:-}" = "--disk-maintenance-only" ]; then
    install_disk_maintenance
    exit
fi

# Install separately after the PostgreSQL backup service and age recipient are ready.
install_postgres_backup() (
    set -e
    live_script=/home/martin/estio-app/scripts/postgres/backup-offsite.sh
    if [ "$(id -u)" -ne 0 ] || [ ! -x /usr/bin/flock ] || [ ! -r "$live_script" ]; then
        echo "PostgreSQL backup scheduling requires root, flock and the live backup script." >&2
        exit 1
    fi
    install -d -m 0700 /var/lib/estio-postgres-backup
    install -d -m 0700 /var/lib/estio-system-health
    cron_file=$(mktemp /etc/cron.d/.estio-postgres-backup.XXXXXX)
    trap 'rm -f -- "$cron_file"' EXIT
    printf '%s\n' \
        "2-59/5 * * * * root /usr/bin/flock -n /run/estio-health-sample.lock /usr/bin/timeout -k 5 85 /bin/bash /home/martin/estio-app/scripts/health/run.sh sample >/dev/null 2>&1 || /usr/bin/logger -t estio-health sample-failed" \
        "4-59/10 * * * * root /usr/bin/flock -n /run/estio-health-media.lock /usr/bin/timeout -k 5 85 /bin/bash /home/martin/estio-app/scripts/health/run.sh media >/dev/null 2>&1 || /usr/bin/logger -t estio-health media-failed" \
        "17 2,14 * * * root /usr/bin/timeout --kill-after=30s 4h /bin/bash $live_script >/dev/null" \
        "31 4 1,15 * * root /usr/bin/timeout --kill-after=90s 4h /bin/bash $live_script --drill >/dev/null" \
        "47 * * * * root /bin/bash $live_script --check-age" \
        "*/10 * * * * root /usr/bin/flock -n /run/estio-backup-monitor.lock /usr/bin/timeout 180 /bin/bash /home/martin/estio-app/scripts/postgres/monitor.sh 2>&1 | /usr/bin/logger -t estio-backup-monitor" \
        "*/5 * * * * root /usr/bin/flock -n /run/estio-backup-request.lock /bin/bash /home/martin/estio-app/scripts/postgres/requested-backup.sh" \
        > "$cron_file"
    chmod 0644 "$cron_file"
    mv -fT -- "$cron_file" /etc/cron.d/estio-postgres-backup
)

if [ "${1:-}" = "--postgres-backup-only" ]; then
    install_postgres_backup
    exit
fi

# The Studio bin purge entry, installed alone. The guarded deploy (deploy-local-build.sh) runs this on every release so the schedule can never be forgotten:
# it replaces only that one entry by name, leaves every other crontab line untouched, and points at the live symlink so a blue/green switch keeps working.
install_studio_bin_purge() {
    local live_scripts="${SCRIPT_DIR}"
    case "${SCRIPT_DIR}" in /home/martin/estio-app-blue/scripts|/home/martin/estio-app-green/scripts) live_scripts="/home/martin/estio-app/scripts" ;; esac
    chmod +x "${SCRIPT_DIR}/run-cron-endpoint.sh"
    # Studio Bin: permanently removes items binned more than 30 days ago (R2 files first, then rows). Nightly at 03:30.
    (crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh studio-bin-purge|api/cron/studio-bin-purge"; echo "30 3 * * * ${live_scripts}/run-cron-endpoint.sh studio-bin-purge 280") | crontab -
    crontab -l | grep -E "run-cron-endpoint\.sh studio-bin-purge"
}

# The Studio schedules entry, installed alone. It is the only consumer of deferred Knowledge notices: a notice held back by quiet hours
# is delivered by the next sweep after its time. Without this entry, a deferred notice never arrives. The guarded deploy installs it on
# every release with the bin purge entry, so the schedule can never depend on a hand-run full install.
install_studio_schedules() {
    local live_scripts="${SCRIPT_DIR}"
    case "${SCRIPT_DIR}" in /home/martin/estio-app-blue/scripts|/home/martin/estio-app-green/scripts) live_scripts="/home/martin/estio-app/scripts" ;; esac
    chmod +x "${SCRIPT_DIR}/run-cron-endpoint.sh"
    (crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh studio-schedules|api/cron/studio-schedules"; echo "*/5 * * * * ${live_scripts}/run-cron-endpoint.sh studio-schedules 110") | crontab -
    crontab -l | grep -E "run-cron-endpoint\.sh studio-schedules"
}

install_access_mail() {
    (crontab -l 2>/dev/null | grep -v 'run-cron-endpoint.sh access-mail'; echo "* * * * * /home/martin/estio-app/scripts/run-cron-endpoint.sh access-mail 55") | crontab -
}
if [ "${1:-}" = "--access-mail-only" ]; then
    install_access_mail
    exit
fi

if [ "${1:-}" = "--studio-bin-purge-only" ]; then
    install_studio_bin_purge
    exit
fi

if [ "${1:-}" = "--studio-schedules-only" ]; then
    install_studio_schedules
    exit
fi

echo "📅 Installing Estio Cron Jobs..."

# Make scripts executable
chmod +x "${SCRIPT_DIR}/cron-gmail-sync.sh"
chmod +x "${SCRIPT_DIR}/cron-outlook-sync.sh"
chmod +x "${SCRIPT_DIR}/cron-ai-automations.sh"
chmod +x "${SCRIPT_DIR}/cron-task-reminders.sh"
chmod +x "${SCRIPT_DIR}/cron-scheduled-messages.sh"
chmod +x "${SCRIPT_DIR}/cron-whatsapp-outbound.sh"
chmod +x "${SCRIPT_DIR}/cron-provider-outbox.sh"
chmod +x "${SCRIPT_DIR}/cron-ai-provider-catalog.sh"
chmod +x "${SCRIPT_DIR}/cron-public-site-domains.sh"
chmod +x "${SCRIPT_DIR}/cron-property-match-profiles.sh"
chmod +x "${SCRIPT_DIR}/cron-property-match-campaigns.sh"
chmod +x "${SCRIPT_DIR}/run-cron-endpoint.sh"

# Check if cron entry already exists (Gmail)
CRON_ENTRY_GMAIL="*/15 * * * * ${SCRIPT_DIR}/cron-gmail-sync.sh"
CRON_ENTRY_OUTLOOK="*/15 * * * * ${SCRIPT_DIR}/cron-outlook-sync.sh"
CRON_ENTRY_AI_RUNTIME="*/10 * * * * ${SCRIPT_DIR}/cron-ai-automations.sh"
CRON_ENTRY_TASK_REMINDERS="*/1 * * * * ${SCRIPT_DIR}/cron-task-reminders.sh"
CRON_ENTRY_SCHEDULED_MESSAGES="*/1 * * * * ${SCRIPT_DIR}/cron-scheduled-messages.sh"
CRON_ENTRY_WHATSAPP_OUTBOUND="*/1 * * * * ${SCRIPT_DIR}/cron-whatsapp-outbound.sh"
CRON_ENTRY_PROVIDER_OUTBOX="*/1 * * * * ${SCRIPT_DIR}/cron-provider-outbox.sh"
CRON_ENTRY_AI_PROVIDER_CATALOG="17 3 * * * ${SCRIPT_DIR}/cron-ai-provider-catalog.sh"
CRON_ENTRY_PUBLIC_SITE_DOMAINS="*/1 * * * * ${SCRIPT_DIR}/cron-public-site-domains.sh"
CRON_ENTRY_PROPERTY_MATCH_PROFILES="37 * * * * ${SCRIPT_DIR}/cron-property-match-profiles.sh"
CRON_ENTRY_PROPERTY_MATCH_CAMPAIGNS="*/1 * * * * ${SCRIPT_DIR}/cron-property-match-campaigns.sh"
CRON_ENTRY_PURGE_TRASH="0 3 * * * ${SCRIPT_DIR}/run-cron-endpoint.sh purge-trash 300"
CRON_ENTRY_SYNC_FEEDS="0 * * * * ${SCRIPT_DIR}/run-cron-endpoint.sh sync-feeds 300"
CRON_ENTRY_TASK_SYNC="*/1 * * * * ${SCRIPT_DIR}/run-cron-endpoint.sh task-sync 120"
CRON_ENTRY_SMS_RELAY_OUTBOX="*/1 * * * * ${SCRIPT_DIR}/run-cron-endpoint.sh sms-relay-outbox 120"

EXISTING_GMAIL=$(crontab -l 2>/dev/null | grep -F "cron-gmail-sync.sh" || true)
EXISTING_OUTLOOK=$(crontab -l 2>/dev/null | grep -F "cron-outlook-sync.sh" || true)
EXISTING_AI_RUNTIME=$(crontab -l 2>/dev/null | grep -F "cron-ai-automations.sh" || true)
EXISTING_TASK_REMINDERS=$(crontab -l 2>/dev/null | grep -F "cron-task-reminders.sh" || true)
EXISTING_SCHEDULED_MESSAGES=$(crontab -l 2>/dev/null | grep -E "cron-scheduled-messages\\.sh|api/cron/scheduled-messages" || true)
EXISTING_WHATSAPP_OUTBOUND=$(crontab -l 2>/dev/null | grep -F "cron-whatsapp-outbound.sh" || true)
EXISTING_PROVIDER_OUTBOX=$(crontab -l 2>/dev/null | grep -F "cron-provider-outbox.sh" || true)
EXISTING_AI_PROVIDER_CATALOG=$(crontab -l 2>/dev/null | grep -F "cron-ai-provider-catalog.sh" || true)
EXISTING_PUBLIC_SITE_DOMAINS=$(crontab -l 2>/dev/null | grep -F "cron-public-site-domains.sh" || true)
EXISTING_PROPERTY_MATCH_PROFILES=$(crontab -l 2>/dev/null | grep -F "cron-property-match-profiles.sh" || true)
EXISTING_PROPERTY_MATCH_CAMPAIGNS=$(crontab -l 2>/dev/null | grep -F "cron-property-match-campaigns.sh" || true)
EXISTING_PURGE_TRASH=$(crontab -l 2>/dev/null | grep -E "run-cron-endpoint\.sh purge-trash|api/cron/purge-trash" || true)
EXISTING_SYNC_FEEDS=$(crontab -l 2>/dev/null | grep -E "run-cron-endpoint\.sh sync-feeds|api/cron/sync-feeds" || true)
EXISTING_TASK_SYNC=$(crontab -l 2>/dev/null | grep -E "run-cron-endpoint\.sh task-sync|api/cron/task-sync" || true)
EXISTING_SMS_RELAY_OUTBOX=$(crontab -l 2>/dev/null | grep -E "run-cron-endpoint\.sh sms-relay-outbox|api/cron/sms-relay-outbox" || true)

# Update Gmail Entry
if [ -n "${EXISTING_GMAIL}" ]; then
    echo "⚠️  Gmail Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-gmail-sync.sh"; echo "${CRON_ENTRY_GMAIL}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_GMAIL}") | crontab -
fi

# Update Outlook Entry
if [ -n "${EXISTING_OUTLOOK}" ]; then
    echo "⚠️  Outlook Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-outlook-sync.sh"; echo "${CRON_ENTRY_OUTLOOK}") | crontab -
else
    # Add new entry
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_OUTLOOK}") | crontab -
fi

# Update AI Runtime Entry
if [ -n "${EXISTING_AI_RUNTIME}" ]; then
    echo "⚠️  AI Runtime Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-ai-automations.sh"; echo "${CRON_ENTRY_AI_RUNTIME}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_AI_RUNTIME}") | crontab -
fi

# Update Task Reminders Entry
if [ -n "${EXISTING_TASK_REMINDERS}" ]; then
    echo "⚠️  Task Reminders Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-task-reminders.sh"; echo "${CRON_ENTRY_TASK_REMINDERS}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_TASK_REMINDERS}") | crontab -
fi

# Update Scheduled Messages Entry
if [ -n "${EXISTING_SCHEDULED_MESSAGES}" ]; then
    echo "⚠️  Scheduled Messages Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-scheduled-messages.sh" | grep -v "api/cron/scheduled-messages"; echo "${CRON_ENTRY_SCHEDULED_MESSAGES}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_SCHEDULED_MESSAGES}") | crontab -
fi

# Update WhatsApp Outbound Recovery Entry
if [ -n "${EXISTING_WHATSAPP_OUTBOUND}" ]; then
    echo "⚠️  WhatsApp Outbound Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-whatsapp-outbound.sh"; echo "${CRON_ENTRY_WHATSAPP_OUTBOUND}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_WHATSAPP_OUTBOUND}") | crontab -
fi

# Update Provider Outbox Recovery Entry
if [ -n "${EXISTING_PROVIDER_OUTBOX}" ]; then
    echo "⚠️  Provider Outbox Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-provider-outbox.sh"; echo "${CRON_ENTRY_PROVIDER_OUTBOX}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_PROVIDER_OUTBOX}") | crontab -
fi

# Update AI Provider Catalog Refresh Entry
if [ -n "${EXISTING_AI_PROVIDER_CATALOG}" ]; then
    echo "⚠️  AI Provider Catalog Cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-ai-provider-catalog.sh"; echo "${CRON_ENTRY_AI_PROVIDER_CATALOG}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_AI_PROVIDER_CATALOG}") | crontab -
fi

if [ -n "${EXISTING_PUBLIC_SITE_DOMAINS}" ]; then
    echo "Public site domains cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-public-site-domains.sh"; echo "${CRON_ENTRY_PUBLIC_SITE_DOMAINS}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_PUBLIC_SITE_DOMAINS}") | crontab -
fi

if [ -n "${EXISTING_PROPERTY_MATCH_PROFILES}" ]; then
    echo "Property match profiles cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-property-match-profiles.sh"; echo "${CRON_ENTRY_PROPERTY_MATCH_PROFILES}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_PROPERTY_MATCH_PROFILES}") | crontab -
fi

if [ -n "${EXISTING_PROPERTY_MATCH_CAMPAIGNS}" ]; then
    echo "Property match campaigns cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v "cron-property-match-campaigns.sh"; echo "${CRON_ENTRY_PROPERTY_MATCH_CAMPAIGNS}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_PROPERTY_MATCH_CAMPAIGNS}") | crontab -
fi

install_access_mail
if [ -n "${EXISTING_PURGE_TRASH}" ]; then
    echo "Purge trash cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh purge-trash|api/cron/purge-trash"; echo "${CRON_ENTRY_PURGE_TRASH}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_PURGE_TRASH}") | crontab -
fi

if [ -n "${EXISTING_SYNC_FEEDS}" ]; then
    echo "Property feed sync cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh sync-feeds|api/cron/sync-feeds"; echo "${CRON_ENTRY_SYNC_FEEDS}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_SYNC_FEEDS}") | crontab -
fi

if [ -n "${EXISTING_TASK_SYNC}" ]; then
    echo "Task sync cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh task-sync|api/cron/task-sync"; echo "${CRON_ENTRY_TASK_SYNC}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_TASK_SYNC}") | crontab -
fi

if [ -n "${EXISTING_SMS_RELAY_OUTBOX}" ]; then
    echo "SMS relay outbox cron entry already exists. Updating..."
    (crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh sms-relay-outbox|api/cron/sms-relay-outbox"; echo "${CRON_ENTRY_SMS_RELAY_OUTBOX}") | crontab -
else
    (crontab -l 2>/dev/null; echo "${CRON_ENTRY_SMS_RELAY_OUTBOX}") | crontab -
fi

# Studio dispatch is service-authorized and SQL-fenced across concurrent hosts.
# Installing this owner is a separately authorized production operation.
# Every 5 minutes: due runs are claimed by next_run_at, so a later tick only delays
# them, and each tick is a database prune plus a due-schedules read (free-plan egress).
(crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh studio-schedules|api/cron/studio-schedules"; echo "*/5 * * * * ${SCRIPT_DIR}/run-cron-endpoint.sh studio-schedules 110") | crontab -

# Studio Bin: permanently removes items binned more than 30 days ago (R2 files first, then rows). Nightly at 03:30.
(crontab -l 2>/dev/null | grep -v -E "run-cron-endpoint\.sh studio-bin-purge|api/cron/studio-bin-purge"; echo "30 3 * * * ${SCRIPT_DIR}/run-cron-endpoint.sh studio-bin-purge 280") | crontab -

# Remove retired schedules that must never be reinstalled.
(crontab -l 2>/dev/null \
    | grep -v -E "api/cron/whatsapp-reconciliation|api/cron/contact-sync|api/cron/scheduled-tasks") \
    | crontab -

if [ "$(id -u)" -eq 0 ]; then
    install_disk_maintenance
fi

echo "✅ Cron jobs installed!"
echo ""
echo "Current crontab:"
crontab -l | grep -E "(gmail|outlook|ai-runtime|ai-automations|task-reminders|scheduled-messages|whatsapp-outbound|provider-outbox|ai-provider-catalog|public-site-domains|property-match-profiles|property-match-campaigns|purge-trash|sync-feeds|task-sync|sms-relay-outbox|estio)" || echo "(no estio-related entries)"
echo ""
echo "📋 Manual verification:"
echo "   - Check logs: tail -f ${APP_DIR}/logs/gmail-sync-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/outlook-sync-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/ai-runtime-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/task-reminders-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/scheduled-messages-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/whatsapp-outbound-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/provider-outbox-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/ai-provider-catalog-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/public-site-domains-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/property-match-profiles-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/property-match-campaigns-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/purge-trash-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/sync-feeds-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/task-sync-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/sms-relay-outbox-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/studio-schedules-cron.log"
echo "   - Check logs: tail -f ${APP_DIR}/logs/studio-bin-purge-cron.log"
echo "   - Test manually: ${SCRIPT_DIR}/cron-gmail-sync.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-outlook-sync.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-ai-automations.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-task-reminders.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-scheduled-messages.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-whatsapp-outbound.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-provider-outbox.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-ai-provider-catalog.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-public-site-domains.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-property-match-profiles.sh"
echo "   - Test manually: ${SCRIPT_DIR}/cron-property-match-campaigns.sh"
echo "   - Test manually: ${SCRIPT_DIR}/run-cron-endpoint.sh purge-trash 300"
echo "   - Test manually: ${SCRIPT_DIR}/run-cron-endpoint.sh sync-feeds 300"
echo "   - Test manually: ${SCRIPT_DIR}/run-cron-endpoint.sh task-sync 120"
echo "   - Test manually: ${SCRIPT_DIR}/run-cron-endpoint.sh sms-relay-outbox 120"
echo "   - Test manually: ${SCRIPT_DIR}/run-cron-endpoint.sh studio-schedules 110"
echo "   - Test manually: ${SCRIPT_DIR}/run-cron-endpoint.sh studio-bin-purge 280"
echo ""
echo "🔐 Don't forget to set CRON_SECRET in your environment!"
