# DearBuild 3.4b2d4a · Store a reviewer-reported selection

**Pilot storage only. Live saves stay off.** The [owner decision](capture-boundary.md) allows a submitted Save to finish after the tab closes. The selection describes the reviewer's report. It cannot establish what appeared on screen. This change adds no active report caller, admission protocol, Review HTTP behavior, setting or user interface.

## Contract for 3.4b2d4b

1. Choose one mode on the server for the whole reserved launch. Bind it through Exchange and Note. Reject unknown, missing or mixed evidence. Never fall back to another mode. Keep the [independent observer](reserved-note.md) separate.
2. Keep the original Note body unchanged. Reject client provenance fields. Check the report against the selector and exact bounded request bytes. A match establishes consistency only. Verify credentials, Studio access, the original session, generation and serving publication independently. Hold admission through commit.
3. In the [Note transaction](../../lib/build/review-authority.ts), call [`reportedReviewNoteColumns(bytes, capture)`](../../lib/build/review-note-storage.ts) only for the verified report mode. Supply the original UTF-8 bytes and the same trusted capture argument as `reviewNoteColumns`. Use the session ticket verifier and exact publication, including timestamp and slot. Reject an undefined result. The projection grants no authority.
4. Insert the returned columns together in one `BuildReviewNote` row. Use the existing transaction, final locked checks and private receipt. On a uniqueness conflict, roll back and reauthorize. Repeat the checks and projection in the original mode. Use `reviewNoteReceiptWhere(projectId, data)` for the exact lookup. Return only the original event ID and database time. Never update a winner.
5. Keep the legacy projection for existing writers and the independent observer. The isolated [capture experiment](../../tests/dearbuild-capture/report.fixture.ts) still uses that projection. It does not activate the new storage path.

The [migration](../../prisma/migrations/20261220100000_dearbuild_reported_selection/migration.sql) adds one nullable column with a pilot-only check. The project and event key permits one insert per event, even for simultaneous requests. The existing statement trigger blocks update, delete and truncate. Legacy inserts omit the column. Null means unspecified. No record receives a retrospective label.

The report binding uses the session verifier as the HMAC-SHA-256 key. Its JSON array starts with `dearbuild.review-note.v2`, `reviewer-reported` and the SHA-256 fingerprint of the original request. The remaining fields follow the original order from project and event through publication slot. Legacy records retain the exact v1 binding. Receipt lookup compares every projected value and tests the source explicitly, including null.

## History and recovery

Only the original author with current owner access can read [exact detail](../../lib/build/review-history-api.ts) with `selectionSource: "reviewer-reported"`. Legacy detail omits the key. Lists and shared filing, comparison and routing inputs keep their original shape. Private guidance signatures omit the null key for legacy captures. New signatures bind the source for reported captures. Guidance responses disclose neither the source nor the private digests.

Apply the migration before using the new Prisma client. Check the five-second lock timeout and the cost of validating existing rows. Review table and column privileges. Existing table grants cover added columns. Limit inserts to trusted writers. The database cannot authenticate a report or reconstruct the session verifier after ticket purge.

Upgrade strict detail readers and guidance verifiers before permitting any report. Older clients can omit the label or reject the new detail. Older guidance code cannot verify a reported original. Close admission and drain writers before any switch or rollback. Retain the column and histories. Keep incompatible readers and writers off.

Restore a verified backup in isolation. Follow [launch and ticket recovery](launch-reservation.md#storage-expiry-and-recovery). Check the constraints, immutable trigger, privileges and original receipts against trusted history. Restore private guidance evidence and keys from the same recovery point. Never infer a missing label. Keep admission closed pending independent verification.

## Offline verification

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) and [five guarded clients](guidance-consent-storage.md#local-checks) under the local typecheck gate. Base the temporary index on `61844f942cc8e128f7d43dac2275562e5a5c9948`. Stage only the storage changes. Use an empty home, dummy URLs, blocked fetch and private PostgreSQL 17 sockets. Run `node scripts/test-dearbuild-project-migration.cjs --prepared-clients` inside the archive.

Run strict TypeScript with no output or incremental cache. Include `lib/build/review-*.ts`, `lib/build/test-postgres.ts`, `lib/build/routing-owner-status*.ts`, `lib/build/feature-comments*.ts`, the Product memory and Review routes, `tests/dearbuild-capture/*.ts*`, Saved comments, Filed comments and the saved pin reader. The default 2 GiB heap ran out of memory. Use `node --max-old-space-size=3072 --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json`.

Run the [new test](../../lib/build/review-reported-selection.db.test.ts) and related suites serially with the offline fetch blocker.

```zsh
node --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-reported-selection,review-note-storage,review-note-transaction,review-reserved-note,review-launch-http,review-note-history,review-history-api}.db.test.ts \
  lib/build/{review-note-association,review-note-features,review-guidance-consent,review-note-association-storage,review-guidance-service,review-guidance-owner,review-guidance,routing-owner-status,feature-comments}.db.test.ts \
  lib/build/review-note.test.ts
```

The first regression run found two comparisons between old and current Prisma clients. The old clients return no source key. The fixtures now require null on the current legacy row and compare every earlier field. The consent fixture applies the same check before and after restore.

### Result

Staged code tree `5b71e2448eb1142d672604c180e87bab24474ca2` passed **211 tests with zero failures or skips**. Six checks covered the new storage path. The other 205 covered related contracts. Focused strict TypeScript and Git whitespace checks passed. The experiment's in-memory writer compiled with its original substitutions. This run did not exercise a browser.

PostgreSQL 17.10 passed the Build migration rehearsal on empty, populated, repeated and restored fixtures. A forced migration failure left the earlier note and filing unchanged. After retry, an older client saved an unlabelled original. The Prisma schema comparison passed. All five private clients retained the existing unrelated `SetNull` warning.

Conflicting inserts, cross-mode receipt lookups, changed bytes, a different session and a one-microsecond publication change failed. The original owner recovered the label through Product memory after a custom restore. Another owner saw no note. Revocation during a wait blocked access. Filing and guidance tests used separate explicit fixture actions. No real sign-in, provider, shared database, full build or deployment participated.
