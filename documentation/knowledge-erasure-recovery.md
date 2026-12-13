# Knowledge erasure recovery

The R2 journal stores original IDs, dependency addresses and object address digests. It carries no source text or object keys. Each record authenticates its previous record. A separate authenticated head detects missing journal records, including after a backup taken before an erasure.

## Enable the journal

1. Use the existing private Studio R2 bucket and the existing Studio S3 identity. Keep the bucket private and use its direct S3 endpoint.
2. Choose a stable UUID for `STUDIO_KNOWLEDGE_ERASURE_LEDGER_ID`. Use a different UUID for every independent database and environment.
3. Apply an indefinite R2 bucket lock to `__estio_knowledge_erasure/v1/<ledger-id>/records/`. Keep the existing bucket rules. Exclude the entire journal namespace from expiry rules. The sibling `head.json` must support conditional updates. [Cloudflare R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)
4. Keep the signing material available to DB recovery operators. The default uses the Studio R2 secret. Set `STUDIO_KNOWLEDGE_ERASURE_SIGNING_KEY` to an escrowed stable key if the S3 credential will rotate. Choose it before initialization. Preserve the same signing material through recovery.
5. Under the existing release and Studio freeze safeguards, apply the storage migration. Set the same journal configuration for web, the Studio worker, and the archive and restore commands.
6. Initialize the journal once. Run `node_modules/.bin/tsx scripts/knowledge-erasure-journal.ts initialize` with the private owner `PGSERVICE` for the unified database. Verify the position-zero receipt before you reopen Studio.
7. Keep the existing merge verification receipt and serving gate. Configure and verify the external protection before enabling owner admission.

An authenticated record can survive a failed database commit. Retry the owner request or let the existing authenticated Studio Bin cron reconcile it. Keep the same request ID and original. A retry resolves to the recorded request. A missing, conflicting or unverifiable journal blocks admission and recovery.

## Back up and restore

Run `scripts/backup-unified-database.sh` through the existing private service configuration. The unified archive retains the checksums and adds an erasure watermark with the export start time. An archive taken before activation records the inactive state. Exclude runtime readiness table data from any separate logical backup. Record the archive retention dates in the existing backup inventory.

Use `scripts/drill-unified-restore.sh` with a private archive on an isolated host. It checks the archive, restores application schemas, and replays the live journal before reporting success. An archive from before the erasure migrations needs all preceding application migrations. The drill can add the erasure migrations when those prerequisites are present.

For an approved recovery, freeze the old service and keep all routes, scheduled tasks, and workers away from the restored database. Use a fresh, isolated target and apply current forward migrations. Run `node_modules/.bin/tsx scripts/knowledge-erasure-journal.ts replay /absolute/archive/erasure-watermark.json` with the target's private owner `PGSERVICE`. Use the live journal namespace for the original database. For an older archive without a watermark, omit the watermark only when its backup format predates the storage migration. Preserve the existing validation, migration and cutover checks.

Replay suppresses the recorded dependencies and verifies the journal head again. It writes readiness only after verification. Readiness binds to the target PostgreSQL cluster and database. An unclean PostgreSQL restart can clear readiness. Keep Studio closed until the replay command succeeds again. Keep the old service frozen until cutover completes so another database cannot admit a later erasure during verification.

Backup expiry, WAL and replica retention require evidence from their respective operators. Capture the archive inventory, retention deadlines and actual expiry verification separately. Use the pending states until there is evidence for each store. Preserve the journal through backup rotation.
