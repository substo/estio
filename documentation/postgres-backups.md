# Encrypted PostgreSQL backups

The [platform recovery guide](platform-recovery.md) covers the admin page, health reports, notifications, retention review, Mac watcher and full-host recovery gates.

The job backs up the unified Estio database to the private Studio R2 bucket.
It uses the S3 API and writes under `postgres-backups/estio/`. Each archive
has a unique key under `scheduled/YYYY-MM-DD/` or `manual/YYYY-MM-DD/`
within that prefix. Dates in object keys are UTC.

## Server setup

- Install PostgreSQL 17 client tools, Node.js 20.12 or later, age, GNU tar,
  Perl's `shasum`, and util-linux `flock`.
- Configure `estio_estio_backup` in `/root/.config/estio/postgres/services`.
  Use an explicit `host` or `hostaddr` of `127.0.0.1` or `::1`.
  Give the role read access for the unified export and erasure check.
  Protect the service file and its password file with mode `0600`.
- Put the Mac's **public** age recipient in
  `/root/.config/estio/postgres/recipient`. Keep the private key on the Mac
  and keep a protected recovery copy outside the server.
- Confirm that `/home/martin/estio-app` points at the trusted live release.
  The root job runs code from that release. Keep its scripts, dependencies,
  and symlink under trusted deployment control.
- Confirm that the live app's `.env` has the Studio R2 keys and bucket name.
  Supply `STUDIO_R2_ACCOUNT_ID` or `STUDIO_R2_ENDPOINT`. Use a private
  bucket without public routes or a lifecycle rule that expires this prefix.
  The credentials need S3 PutObject and GetObject access.

After the release and credentials are ready, install the dedicated schedule:

```bash
sudo /bin/bash /home/martin/estio-app/scripts/install-cron.sh --postgres-backup-only
```

The installer writes `/etc/cron.d/estio-postgres-backup`. The job runs at
02:17 and 14:17 in the server's cron timezone. The cron entries use the live
symlink across releases. A shared `flock` prevents concurrent uploads from
this server. The age check runs at minute 47 every hour.

The scheduled job uses `scripts/backup-unified-database.sh` and captures
`service-functions.tsv` after the dump. Keep schema and role grant changes
outside the export window when preparing a cutover recovery point.
The existing exporter checks the Knowledge erasure state. If operators
activate erasure journaling, arrange and test its credentials for this job
before relying on the schedule. The current schedule runs the exporter
with the loopback service environment.

Staging is private under `/var/lib/estio-postgres-backup/work`. The job
streams tar output directly into age. Ordinary runs remove plaintext
before upload. The twice-monthly drill keeps the staging export through
verification and the isolated restore. Both modes clear staging on exit. The next locked run
clears any staging left by a hard shutdown. Allow space for both the
database dump and the encrypted archive during encryption. The current
single-object upload accepts up to 4 GiB of ciphertext.

## Upload the final export

On the server, supply the absolute path to the completed export. This
example assumes the export directory is named `final-export`:

```bash
sudo /bin/bash /home/martin/estio-app/scripts/postgres/backup-offsite.sh \
  --upload-existing /root/.config/estio/postgres/final-export
```

Keep the source directory private and stop any writes to it before the
command runs. Provide `database.dump`, `database.toc`, `SHA256SUMS`,
`service-functions.tsv`, and any `erasure-watermark.json` from the unified
export. The job checks the manifest. When it lacks the grants file hash,
the job adds that hash to the manifest inside the encrypted archive.
The operator retains control of the original export directory.

The command prints a JSON receipt after it retrieves the R2 object and
matches the ciphertext byte count and SHA-256. Save the receipt with the
cutover records. Retries reuse one create-only object key within a run.
A new run uses a new key. Check the log for the key if a PUT completed
but the job could not verify it.

## Monitor and restore

Run a scheduled backup on demand, then check its receipt:

```bash
sudo /bin/bash /home/martin/estio-app/scripts/postgres/backup-offsite.sh
sudo cat /var/lib/estio-postgres-backup/last-scheduled-success.json
sudo /bin/bash /home/martin/estio-app/scripts/postgres/backup-offsite.sh --check-age
sudo journalctl -t estio-postgres-backup
```

The age check exits with an error and logs at error severity if the last
verified scheduled receipt is missing or more than 14 hours old.
Monitor the journal tag with the server's alerting. Also monitor receipt
age from outside the server if you need to detect a server outage.
Manual uploads do not advance the scheduled receipt.

Use authenticated S3 access to download the object named in the receipt.
On the Mac, use a private scratch directory on encrypted storage:

```bash
umask 077
shasum -a 256 backup.tar.age
mkdir restore-input
set -o pipefail
age -d -i /absolute/private/estio-backup-identity backup.tar.age | tar -xf - -C restore-input
(cd restore-input && shasum -a 256 -c SHA256SUMS)
```

Compare the ciphertext SHA-256 to the receipt before decrypting. Run the
disposable restore drill in [Unified database recovery](unified-database-recovery.md).
Record the archived service grants with the restore evidence. Keep separate
recovery copies of R2 media, required application secrets and config.
The object checksum proves transfer integrity. Verify database recovery
with a disposable restore.

## Isolated database drill

The guarded installer schedules an additional backup and drill twice a month. Run the same command under a maintenance lease when needed.

```bash
sudo /bin/bash /home/martin/estio-app/scripts/postgres/backup-offsite.sh --drill
```

This drill currently requires an inactive erasure journal and a reachable primary. Review `drill.log` and `last-drill.json` in the protected state directory. Keep the separate Mac decryption test. Include `storage-config.mjs` with the upload script when staging tools outside the live checkout.

## Manual rotation and retention

To rotate the age recipient, generate the new identity on the Mac and
replace the server recipient file atomically with the new public recipient.
Run and verify a new backup. Download and decrypt it on the Mac before
treating the rotation as complete. Keep prior private identities while
any archive needs them.

The job has no remote deletion or lifecycle management. Keep all backup
objects and Studio media until the operator explicitly confirms retention.
After approval, review exact keys under `postgres-backups/estio/`, preserve
the required cutover and verified restore points, and remove only the
approved archive keys through authenticated R2 access.

## Offline checks

Run the tests from the checkout with Node.js, age, tar and shasum:

```bash
node --test scripts/backup-unified-database.test.mjs scripts/postgres/backup.test.mjs
```
