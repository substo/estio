# Backups and recovery for Estio and Substo

## Phase 1. Observe and contain

Open **Admin → Platform overview → Backups & recovery** on Estio. The route and each action require a current Estio platform administrator without impersonation. Both apps use this one database. All timestamps are UTC. The page reads a small local report. It never needs a database dump, a signed download URL or an encryption key.

The dedicated cron file comes from `scripts/install-cron.sh --postgres-backup-only` on each guarded deployment. It keeps existing cron jobs intact. Run the monitor through the canonical live symlink. Never use a sibling checkout's production variables.

| Check | Cadence | Failure response |
| --- | --- | --- |
| Encrypted upload and R2 read-back | 02:17 and 14:17 | Keep prior recovery points. Check the stage in the server journal. |
| Backup age | Hourly at minute 47, also every monitor run | Investigate if the latest verified receipt is over 14 hours old. |
| Server monitor | Every 10 minutes | Investigate a 20-minute gap, an invalid receipt, missing R2 object, stopped cron, DB error or less than 8 GiB free. |
| Admin request | Every five minutes | Check the queue after 30 minutes. Never replay a half-finished run blindly. |
| Mac monitor | Every 10 minutes while logged in and awake | Check both sites and the host heartbeat in R2. Alert on two consecutive failures. |
| Restore drill | 04:31 on the first and fifteenth | Review failures immediately. A report older than 30 days is overdue. |

**Back up now** queues one fixed marker. It accepts no commands, targets or paths. The locked consumer checks a one-hour cooldown. Successful extra runs follow the scheduled archive policy. Refresh after the next monitor pass. Admin notifications go to the recipient's Estio Location inboxes on a change of state. **Test my notification** sends a private inbox test, limited to once per ten-minute window. An outage of PostgreSQL can prevent delivery. The journal and Mac watcher provide independent evidence.

The host writes an inventory and health report in `/var/lib/estio-postgres-backup` and a restricted heartbeat under `postgres-backups/estio/monitor/`. The heartbeat includes the current archive receipt and health codes. The Mac stores encrypted copies in `~/Backups/estio/automatic` by SHA-256. It checks each downloaded file against the server's receipt and preserves older copies. Allow at least 25 GiB free on the Mac. Restore alerts depend on macOS notification permissions. If the Mac sleeps or is offline, it cannot detect outages until it wakes.

Run `bash scripts/postgres/install-mac-monitor.sh` from the Mac canonical checkout after a watcher change or R2 credential rotation. It installs a private bundle and the R2 settings in `~/.config/estio/backup-monitor`. No login key or database credentials are required by the watcher. Inspect `monitor.json` in the automatic backup directory. Stop the watcher with `launchctl bootout "gui/$UID/co.estio.backup-monitor"`. The LaunchAgent loads on next login unless its plist is also removed. Do not copy its credential file into Git.

## Phase 2. Retain and test

Keep all scheduled archives from the last 14 days. Keep the newest per UTC week through 56 days and the newest per UTC month through 366 days. Always preserve the two newest files and the current verified receipt. Only completed scheduled archive names qualify. Manual exports, the migration snapshot, media, the erasure journal and unknown keys never qualify. Review `review.json` monthly under the maintenance lease. Confirm at least two independent verified recovery points before approving exact keys. Recheck the list and pause during investigations. The code has no object deletion operation. Review Mac disk use separately.

The drill uses the plaintext export in private staging after successful encrypted upload and read-back. It restores only into a new disposable PostgreSQL cluster on a private Unix socket. It compares the table inventory with the archive, checks the migration ledger, foreign keys, indexes, realm membership and erasure state, and exercises the runtime grants. It checks the current primary before and after the inventory. It shuts down and removes the scratch cluster before publishing the drill result. A failed drill keeps the verified backup receipt and records a separate failure. Review the private drill log. If interrupted by host failure, inventory any residual scratch directories before reuse.

The drill does not prove that the off-host key remains accessible. Quarterly, download from R2 on an independent machine, verify the encrypted receipt, decrypt on protected storage, check all hashes and follow [unified recovery](unified-database-recovery.md). Include media samples from both realms. Never bring a restore online solely because the archive decoded.

## Phase 3. Prepare for total host loss

The current development targets are a 12-hour nominal backup interval and a four-hour recovery rehearsal. These are targets, not a guarantee. A host failure during an upload can increase loss. The following items block certification for a customer launch.

1. Store the recovery key independently of the Mac under owner control. Test access from another machine. Separate production, backup and recovery identities. Protect copies against account compromise. Review immutable retention and costs before locking any storage.
2. Follow [Knowledge erasure recovery](knowledge-erasure-recovery.md) to protect the exact journal prefix, escrow signing material and activate under a freeze. Only record paths can be locked. Keep the head mutable. Update the backup service environment and replace the inactive-only drill with verified journal replay before activation. Never initialize a new journal after a loss.
3. Preserve a separate inventory of Clerk settings, R2 media and metadata, KMS access, server-only secrets, Caddy, DNS, roles, extensions, cron, system services, Redis and the canonical release manifest. Test restoration of each dependency. A database export contains media references only.
4. Add an always-on monitor in a different failure domain with an authenticated escalation destination. Test missed heartbeats during an outage. Record receipt by a human. The signed-in Mac is a development fallback.
5. Budget and test an isolated replacement host before launch. If the data-loss tolerance falls below the snapshot interval, add physical base backups and continuous WAL archiving, retain logical exports and rehearse timestamp recovery. See [PostgreSQL continuous archiving](https://www.postgresql.org/docs/17/continuous-archiving.html).

## Phase 4. Recover under incident control

1. Record incident time, last confirmed write, release and operator. Fence the original host, workers, scheduled endpoints, companions and inbound webhooks. Preserve evidence and both data sets. Never point either app back to stale Supabase.
2. Provision an isolated replacement with compatible PostgreSQL 17, extensions, local roles, no public database listener and no external side effects. Recover key access and configuration through private channels.
3. Verify the newest trusted off-host archive, restore both schemas and privileges, apply reviewed forward migrations and validate erasure evidence. If the journal is inactive and the primary is lost, **keep the restored data isolated**. No old receipt or snapshot can certify that a later erasure did not occur.
4. Reconcile all writes, deliveries, external sends, jobs and media since the snapshot. Measure loss. Obtain owner acceptance before reopening. Verify both realms, scoped access, settings decryption, media, application health and workers.
5. Issue a new target-bound receipt under the guarded handover. Use the canonical migrate-only release and a single writable target. Re-enable consumers in stages. Verify another off-host copy, independent check and alerts. Record elapsed time, loss and follow-up actions.

See [PostgreSQL handover](postgres-handover.md) and [encrypted backups](postgres-backups.md) for private operator commands.
