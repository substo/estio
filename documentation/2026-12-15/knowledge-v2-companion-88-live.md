# Knowledge v2 Review and Companion 88 rollout

15 December 2026. All times use Cyprus time. The owner approved release `756223ab0cd3fb519cedf59042ef87eb5ff62d5a` and an idle Mac update. The [release checks](knowledge-v2-companion-88-release.md) cover the full build, Review, notification delivery and the saved Skip regression.

## Preflight

The clean canonical checkout matched the fetched `release/studio-go-live` tip. Green served `685b7609` with build `JEwFKxtH6j_gSM8dRqYuH`. The two standalone starts and 15 targeted tests passed again. The database had no unfinished or pending migrations. All 31 rollout checksums and all 431 saved citations matched.

Substo reported Companion 87, Setup 14, Codex and E5. Claude had failed admission. Estio had no paired computer. Both editions reported no paid holds or recent settlements. The enabled conversation watch used Ask first. Two collection retries had produced no successful comparison. The initial cursor remained unchanged. The baseline contained 33 turns.

The designated Library record still had four runs, including three slide passes. No new slide pass or Library import followed migration `20261219240000`. No legacy import, curation, extraction or triage job was queued or running. Keep C.2, C.4 and C.7 open. No manual job ran.

## Build space

Only the detached Companion 87 preview cache was cleared. It occupied 3,783,561,216 allocated bytes. The detached Phase 3 through 6 previews retain their build IDs and manifests. Each now holds its server output in a private `server.tar.gz` beside `server-archive.json`. Every archived file matched its original hash, mode and owner. Compression recovered about 425 MB. To restore an idle preview, verify the archive digest in that record. Run `tar -xzf server.tar.gz` in that preview only when the server directory is absent.

The canonical deployment started at 13:21. The owned cache preflight reported 24,228,900,864 bytes free against the applied requirement of 22,884,901,888 bytes. The backup check skipped a working-tree backup because the checkout was clean.

## Production verification

`PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` built 110 pages. Prisma found no pending migrations. The hosted worker passed all 11 checks after its first heartbeat. Caddy switched to blue. The 20-second soak passed. The script scheduled the green process to drain after 900 seconds. The Studio schedule sweep returned HTTP 200. The deployment exited 0 at 13:33 without rollback.

The manifest, canonical build, Estio HTML, Estio version endpoint and Substo sign-in HTML matched `F6p2NZnBp84ASGcfsXgwH`. Estio health succeeded. Signed-out Substo Knowledge returned 307 to same-origin sign-in. PM2 reported blue, the hosted worker, scraper and viewing relay online. The worker heartbeat matched the release with all 12 required handlers. All 31 rollout checksums and 431 quotes still matched. The journal stayed inactive. No public Knowledge versions existed.

The read-only CLI notification selection ran under the application role. It found no eligible notice. The two Harbour Library citation snapshots matched and the test proposal remained pending. These checks do not prove live bell delivery or signed-in navigation speed.

Six-second samples reached a low of 21,041,250,304 free bytes. The inventory after lease release reported 24,251,101,184 bytes. Next repeated its browser data and protobuf warnings. The production dependency install reported 66 npm audit findings, including 37 high and three critical. The install summary does not establish exposure in any specific route. No dependency versions changed as part of this verification.
