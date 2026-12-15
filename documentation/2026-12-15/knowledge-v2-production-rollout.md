# Knowledge v2 production rollout

15 December 2026, Cyprus time. The owner approved the retry at `959ecc17b0799f777e6abf788a999efa5228f366` and the Companion 84 startup after verification. Claude permission covers only startup checks.

## Serving release

The canonical `release/studio-go-live` checkout matched the fetched tip and had no local changes. Both standalone startup tests passed again. The [worker repair](knowledge-v2-standalone-worker.md) also passed the configured disposable worker test described in the [tracker](../knowledge-v2-progress.md). The previous production attempt applied all 29 migrations and kept green on traffic after worker readiness failed.

The retry ran `PRISMA_SCHEMA_SYNC_MODE=migrate-only ./deploy-local-build.sh` from the canonical checkout at 07:44. The backup check skipped a working-tree backup because the tree was clean. The build produced 110 static pages. Prisma found no pending migrations. Production accepted the new worker on its third readiness probe. All 11 checks passed. Caddy switched to blue at 07:55. The 20-second soak passed and the deploy exited 0. No traffic rollback occurred. PM2 scheduled the green process to drain after 900 seconds.

- The deployed manifest, canonical build ID, Estio version endpoint, Estio HTML and Substo sign-in HTML all returned `dklDd79cRgUvEKzNe5Qvg`. Estio health returned HTTP 200. Substo redirected a signed-out document request for Studio to sign-in. Its host policy blocks the Estio health and version endpoints.
- The Studio worker had a fresh heartbeat for that build, 15 handlers and all 12 required handlers. The scraper and viewing relay passed. The Android egress trial had expired. The gateway and WhatsApp Web bridge stayed off. The Studio schedule and Bin cron entries were installed. The schedule sweep returned HTTP 200.
- A fresh database connection found zero pending or unfinished migrations. All 29 checksums matched. All 431 quotes matched their evidence and hashes. Seven unpublished pages remained. No public Knowledge versions or erasure installations existed. Privacy erasure stays off.
- The build and companion share a volume. The preflight reported 27,194,638,336 free bytes. Six-second samples reached a low of 23,116,587,008 bytes. The post-deploy inventory reported 26,102,779,904 bytes. The applied reserve is 10 decimal GB. The active task build remains protected.
- The unchanged dependency lock produced 66 npm audit findings, including 37 high and 3 critical. The build repeated the existing protobuf and browser-data warnings. Next skipped type validation. Separate checks found no new diagnostics in the changed files. The pre-existing Substo contact-email test still fails on the previous release.

## Paired computer

The Location queue was empty when the existing LaunchAgent started at 07:56. The first fresh Substo heartbeat reported Companion 84 and applied Setup 14. Processing stayed enabled, with no local block. The Mac reported the E5 encoder, budget, resource management, project learning, continuation, maintenance and subject creation capabilities. The answer and paste contracts were version 2. Codex 0.177.3 passed. Claude 2.1.346 remained under its automatic admission check after a provider rejection. Neither edition reported paid holds or settlements. Estio had no paired Mac. No provider order, pairing or spending settings changed.

At 08:04 the live build still matched blue. The worker had all 12 required handlers and zero due, expired or uncertain jobs. Companion 84 had reported within 90 seconds. Codex remained admitted. Claude hit a rate limit before generation during startup and one automatic retry. The companion kept the check pending under its normal backoff. No manual retry ran. Studio recorded zero paid usage rows since the deployment.

## Follow-up

The hosted conversation watch queued by the release sweep failed with the generic collection error before the Mac restarted. Eight jobs of the same kind had failed in the preceding 48 hours before cutover. The failure record alone does not identify their underlying errors. A later read-only comparison confirmed an independent incompatibility. The live SQL function `studio_knowledge_watch_companion_job` still requires `knowledgeLocalProjectVersion=1`. The current companion and server no longer supply this flag. The active device matched the authorized account, Location, checkout, handler and remaining capability requirements. Older fixtures still set the retired flag. Reproduce the current path with the actual reported capabilities and preserve source authorization and cursor safeguards. No watch was rerun or edited.

[Combined live acceptance](../2026-12-14/knowledge-v2-release-acceptance.md) remains open for signed-in screens, physical interruption and recovery, a connected channel, real project learning and multi-day maintenance. No real Website publication or erasure was attempted.
