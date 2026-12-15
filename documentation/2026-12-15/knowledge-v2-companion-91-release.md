# Knowledge reader and Companion 91 release checks

15 December 2026. The release base was `e87eb26b`. The hosted service on green was `e9727d40`, build `T0Pgel_T4n3O9llm_PqBR`. The [Companion 90 update](knowledge-v2-companion-90-live.md) already ran on the paired Mac. The hosted release will include its compatible conversation comparison changes.

## Included corrections

- [Mobile subject and Review](knowledge-v2-subject-mobile-layout.md) keep header actions, the topic hint and the More menu inside narrow viewports.
- [Numbered citations](knowledge-v2-statement-bullet-citations.md) open a saved evidence revision. Topic briefs still point to Statements. Earlier malformed bookmarks do not acquire a second URL scheme.
- [Reader access](knowledge-v2-reader-access-correction.md) filters restricted evidence before preview and History pagination. This supersedes the [earlier failing membership check](knowledge-v2-evidence-access-check.md).
- [CLI notices](knowledge-v2-cli-notification-transitions.md) distinguish recovery from a repeat failure. [Companion 91](knowledge-v2-selected-model-notifications.md) reports selected model outcomes. Prior outcomes cannot authorize a new process.

## Verification

I compared the tested routing tree `36407353` with `5d32bf28`. Only the report and tracker differed. The final PostgreSQL 17 and pgvector log contained 137 passes, zero failures and zero skips. The routing suite completed its SQL assertions. Both live flags were disabled.

The independent marker check used the same disposable database after the normal outline assertions. The member received zero numbered targets, zero preview rows and zero detail rows for the restricted evidence. Both quote marker checks were false. The saved resolver returned unavailable. The owner could still open the quote. Other tests included 51 permitted citations, a hidden item before the first page, a source permission change and an older retained revision.

The combined checks included 83 routing, settings, CLI and device tests, nine disposable notification database tests and both isolated standalone startup tests. The final reader change did not alter those entrypoints. I also ran the browser, reading policy and presenter checks on `5d32bf28`. The first standalone command lacked the JSX test configuration. The other 30 checks passed. All 59 Knowledge screen tests passed after selecting the repository's `tsconfig.jsx-test.json`. Strict TypeScript passed for the 21 changed TypeScript entries, declarations and imports. The release diff check passed.

The browser fixtures used intercepted traffic, light and dark styling and widths of 320, 360, 390, 430, 768 and 1280 pixels. The [signed-in findings](knowledge-v2-signed-in-substo.md) refer to the earlier hosted build. A fresh signed-in check requires the new web release.

## Production baseline

The deployment manifest, HTML, version endpoint and canonical build ID matched. The web service, Studio worker, scraper and viewing relay were online. The web database role had access to the tables and functions used by the corrected reader. That check was a read-only privilege query. No Prisma files, deployment script or dependency lock changed since `e9727d40`.

Before the build, Substo reported one paired Companion 90 with Setup 14, E5 and Codex ready. Estio had no paired device. Active jobs, queued jobs, leased embeddings, watch leases and paid holds were all zero. The [scheduled comparison](knowledge-v2-companion-90-live.md) still had its original position at the last read. A hosted rollout triggers an automatic schedule sweep for opted-in watches. Do not start a manual replay.

The production migration ledger showed 279 records with no unfinished or pending migrations. All 33 Knowledge rollout checksums matched. All 431 citation snapshots matched the saved text and SHA-256. Erasure readiness passed with no installed journal. No public Knowledge version existed. No production rehearsal was needed for this batch because the schema and migration files were unchanged.

I reran 23 conversation comparison, recovery and tool tests. All passed. The [slide-only recovery check](knowledge-v2-slide-renewal.md) also passed. Those checks use synthetic data. They do not prove completion of the live scheduled watch or sustained processing on a real device.

## Release sequence

Use the clean canonical checkout for the hosted rollout. Keep the existing pairing, approved source scope, Ask first policy, spending controls and disabled erasure setting. Verify the served build against the manifest and HTML, then check the companion workload. Upgrade only an idle Mac. The hosted release accepts the old heartbeat while the Mac finishes any active job. Verify the new heartbeat, startup checks, E5, and usage. Repeat the [read-only signed-in checks](knowledge-v2-signed-in-substo.md#retest-after-integration) without deciding proposals or marking notifications read. Use only disposable test sources for new project or channel work.

## Build and local space

One full `npm run build` on clean `5d32bf28` generated 110 static pages with build ID `hwVBjp3XZz85hwLy_VSCz`. The build used public release configuration and local placeholders for database access and credentials. Next skipped its own type validation. The separate strict check passed. The existing browser data, webpack cache and protobuf warnings repeated.

The two-second free space samples started at 24,786,690,048 bytes, reached a minimum of 16,579,055,616 and ended at 17,648,922,624. The paired Mac's floor was 10 decimal GB. The previous preview kept its build ID and manifests. Removing only its verified idle compiler cache recovered 3,774,455,808 allocated bytes. The next measurement was 23,573,671,936 bytes. Check headroom again before the canonical build.
