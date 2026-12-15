# Knowledge consent and usage rollout

15 December 2026, Cyprus time. The owner approved release `e9727d400dc73a1361576ad25ca4a5cac1e23608`, both migrations and the idle update to Companion 89. [Combined release checks](knowledge-v2-companion-89-release.md).

## Production

The canonical checkout was clean and matched the freshly fetched release tip. Both standalone starts and 43 focused checks passed again. Before the switch, Substo reported Companion 88 with Setup 14, Codex and E5 ready. Estio had no paired computer. Neither edition reported a paid hold or recent settlement.

The guarded `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` ran from 14:21 to 14:33. The backup check skipped a working-tree backup because the checkout was clean. Next generated 110 pages. Prisma applied `20261219270000` and `20261219271000`. The hosted worker reported the new build and 12 required handlers. Caddy switched to green. The 20-second soak passed and the script scheduled blue to drain in 900 seconds. The schedule sweep returned HTTP 200. The deployment exited 0 without traffic rollback.

The serving manifest, local build, Estio HTML, Estio version endpoint and Substo sign-in page all matched `T0Pgel_T4n3O9llm_PqBR`. Estio health succeeded. Signed-out Substo Knowledge redirected to same-origin sign-in. PM2 reported green, the hosted worker, scraper and viewing relay online.

The ledger showed 33 matching rollout checksums with zero pending or unfinished migrations. All 431 citation snapshots matched. No scheduled outline grant or outline candidate existed. The server role could read the grant state but could not execute the internal usage helper directly. The old token refusal still had unknown counts. Privacy erasure stayed inactive. No public Knowledge version existed.

The local space check reported 24,060,030,976 bytes free before the build. Six-second samples reached 20,372,512,768 bytes at minimum. The inventory after lease release reported 22,984,245,248 bytes. The browser data and protobuf warnings repeated. npm reported 66 dependency findings including three critical ones. These match the prior install summary. No package versions changed in the release.
