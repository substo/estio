# PostgreSQL handover for Estio and Substo

## Deployment contract

The two apps share PostgreSQL 17 on the application host. The server listens only on 127.0.0.1. Use the private maintenance lease for administration. Keep the database outside both release slots. Use the [canonical release workflow](release-workflow.md) for all releases.

- The Mac production build uses an unreachable placeholder. Only the server knows the actual PostgreSQL passwords. Never copy production connection strings to development.
- The server merges the private runtime overlay at `/root/.config/estio/postgres/runtime.env`. Both URLs in the runtime process use `estio_app`. Only the migration subshell sources `migrate.env` for `estio_owner`. Keep both files and `services` at mode 0600.
- The backup login uses read access and bypasses row security for complete exports. Keep this dedicated cluster limited to Estio. The trusted backend checks the user, realm and Location. The app can read Studio rows and invoke approved functions. It cannot change the schema or edit the migration ledger. Review new table policies and function grants in each migration.
- A handover marker in the release state directory holds hosted job claims. While held, the worker executes its real claim in a transaction and rolls it back. The sequence can advance. No handler receives a job. Only successful manifest publication releases the hold.
- A verified URL, original Studio migration digest, archive digest and copy digest are required. The receipt belongs to the target. Preserve the old receipt separately. Credentials or database identity changes require operator revalidation. Never copy the old receipt over the new one.

## One-time transfer

The December scripts are specific to 301 application tables, 295 completed migrations, schema 29 and inactive Knowledge erasure. They refuse a changed inventory. They are not generic disaster recovery commands.

1. Check both application identities, source and destination, serving manifest, consumers, queues, disk, rollback evidence and the active lease. Freeze other deployments. Drain web, cron endpoints, relays, workers and local tools. Keep old processes stopped and save the stopped state. Move the old gate receipt to private storage. Save the previous environment and process configuration privately.
2. Stage the reviewed transfer helpers under `/root/.config/estio/postgres` with private access. Use an authenticated service named `original` for the unified source. Use private loopback services for the new roles. Keep the actual credentials outside Git. Set the claim hold before transfer.
3. Run `scripts/postgres/freeze.sql` with the original service through the maintenance lease. It locks the application tables for the final export and comparison. A new archive and empty destination are mandatory. Never overwrite a failed restore. Check the command outcome and receipt before proceeding.
4. The transfer exports a consistent archive, records service function privileges, encrypts the archive to the Mac and verifies the remote copy. It restores only the two application schemas with local ownership. It checks row hashes, sequences, functions, constraint definitions, migration history, realm membership, erasure status and runtime privileges. Verify the encrypted copy independently on the Mac.
5. The release operator builds the clean canonical tip and runs the guarded migrate-only deployment. Keep the source fenced. Treat the first target runtime start as the point after which writes are possible. Check both hosts and every PM2 process. Test the first scheduled backup and the alert check.

## Recovery

Before a target runtime start, a failed move can return to the original deployment only after fencing the target and verifying the source, credentials and receipt under the lease. Once the target may have accepted work, keep the old application stopped. Preserve both databases. Repair the new service or reconcile all changes before any reverse move. Never reopen the old source through an application rollback alone.

Follow [unified recovery](unified-database-recovery.md), [erasure recovery](knowledge-erasure-recovery.md) and [off-host backups](postgres-backups.md). Inactive erasure verification still requires the authoritative primary. Never certify a replacement from an old inactive watermark alone. Protect and activate the authenticated external erasure journal under its own procedure before allowing permanent erasures. Keep R2 media, Clerk settings, KMS access and deployment secrets separately recoverable.

Development uses the [private Mac cluster](postgres-development.md). Run the start command after a Mac reboot. Refresh the schema-only baseline after migrations. The local cluster contains synthetic data only.

## Runtime privilege verification

Stage `dispatch-grants.sql` alongside `runtime-grants.sql`. The latter includes it during a fresh restore. The import scheduler uses a backend-only function. Three notification tables allow changes only to delivery fields. The Library, YouTube and device lookups need row locks. Their update policies reject new row versions. Do not grant the service role or browser additional privileges. The erasure administration functions remain restricted.

Run `psql -Xw -v ON_ERROR_STOP=1 -f scripts/postgres/verify-dispatch.sql` as cluster administrator against a populated isolated restore. The probe rolls back. Check the next scheduled Studio run for HTTP 200 and zero unconfirmed imports. A healthy worker alone does not test the notification dispatchers.
