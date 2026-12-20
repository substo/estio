# DearBuild 3.4b2a — Save a Library observation once

Local candidate on `t3/review-note-transaction` from `353a0a12e2871e79a19aa3cc8e52907f5b81ee2b`. Keep Review disabled. The [server transaction](../../lib/build/review-authority.ts) has no application caller. The existing POST still accepts only its four [session actions](review-endpoint.md).

## Server contract

Call `submitLibraryReviewNote(request, tabProof, session, verifyCapture)` once per explicit submission. Use the original request, the same launch-bound proof as Check and the session secret from the protected transport. Never accept these credentials in the note. The future adapter must enforce the full [endpoint policy](review-endpoint.md), including wire cookies, launch selection, browser headers and private no-store responses. Do not treat an earlier Check as permission to write.

The service requires the Review switch and production environment. It binds the original Estio administrator, pilot membership, edition, origin and active Studio Location before reading the body. The [reader](../../lib/build/owner-request.ts) enforces the 65,536-byte limit while streaming. The [storage projection](../../lib/build/review-note-storage.ts) validates strict UTF-8 JSON, rejects duplicate names and extra fields, and hashes the original bytes. Only server authority supplies attribution. No raw request, ticket verifier or Location ID goes into the note.

Supply a trusted, request-bound [capture verifier](../../lib/build/review-note-capture.ts). There is no default or production implementation. It must independently verify the live saved-source Library view in this tab and session. Verify the serving publication against the actual process and artifact. Return only the exact route, view and the two verified publication projections. Return null on uncertainty. Use local checks only. Keep network calls, effects, raw manifests, credentials and logs out of the callback.

The service compares revision, build ID, source fingerprint, exact publication time string and slot. It takes a detached snapshot before locking the ticket. It repeats the checks after the ticket wait, after the final authority locks and before delivery. A mismatch before commit aborts the transaction. A late failure suppresses the receipt. These samples cannot lock a deployment or detect changes that revert between observations. Request state cannot reveal a Clerk revocation that has not reached it.

## Commit and recovery

1. Recheck Studio and [Review authority](review-authority.md). Lock the exact [session ticket](review-grant.md) for share inside the same read-committed transaction as the insert. Check PostgreSQL wall time and authority after waits. Hold the final account, scope and profile locks through commit.
2. On an insert uniqueness conflict, roll back first. Reauthorize the original actor. Repeat the guarded transaction and ticket checks for a lookup only. Match all projected columns in the authorized project, including nulls and both digests. Select only the database timestamp.
3. Return only `{ eventId, recordedAt }` after successful commit and delivery checks. The timestamp is the original UTC insert time. All failures become the same `BuildForbidden` without a private cause. Keep note contents, parameters and database errors out of diagnostics.
4. After an uncertain response, preserve the prepared bytes. Retry only on explicit request with the same event, bytes, live session and capture. A changed context cannot retrieve the original receipt. Never update, delete, reassign or automatically resubmit a note.
5. Keep targets unattached until [resolution](library-pin-resolution.md). Record corrections separately. A receipt cannot approve guidance, open a discussion or start work. Follow the [storage recovery procedure](review-note-migration.md) and purge tickets on restore.

## Disposable verification

**103 tests passed with zero failures and zero skips.** Strict targeted TypeScript and Git whitespace checks passed. Node 26.6.0 used Prisma 6.19.2 and disposable PostgreSQL 17.10 on private Unix sockets. The [13 transaction cases](../../lib/build/review-note-transaction.db.test.ts) used simulated Clerk and Next state and synthetic release evidence.

- The reader accepted a 65,536-byte stream split inside an emoji. It rejected oversized streams, bad lengths, malformed input, duplicate fields and authority claims. Changed spacing, escaping or coordinates that round identically could not recover a receipt.
- PostgreSQL showed the second insert waiting behind the first. Identical submissions returned one timestamp. Different bytes under one event produced one success. Two different events both committed. A second session or reviewer could not retrieve the first receipt. The [storage suite](../../lib/build/review-note-storage.db.test.ts) separately exercised a second synthetic project and restore.
- Blocked operations lost access on membership replacement or revocation, administrator demotion, team removal, profile deletion, session change, End and expiry. A publication change of one microsecond or loss of the live capture also prevented delivery. Inconsistent stored fields failed recovery even with matching digests.
- A deferred database error and a pre-commit abort left no note. An interruption during deferred commit left one note. An authorized explicit retry returned its original receipt. The existing job, approval, decision history and product node stayed unchanged. No discussion, edge or control appeared.

Check `python3 scripts/local-heavy-work.py status` first. Use the first [guarded script](combined-checks.md) through the legacy client export in one fresh zsh process. The run archived the staged Git tree with `git write-tree`. Use `HEAD` for the committed candidate. Keep both generations inside the checked Python block with private package copies and EXIT cleanup. Replace the remaining commands with the following inside that same script.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/product-memory.db.test.ts","lib/build/product-memory-api.db.test.ts","lib/build/project-access.db.test.ts","lib/build/operator-recheck.db.test.ts","app/api/build/review/route.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-transaction.db,review-note-storage.db,review-note,review-endpoint.db,review-authority.db,review-grant.db,product-memory.db,product-memory-api.db,project-access.db,operator-recheck.db}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

The existing endpoint test used offline Chrome with intercepted requests. No production verifier, live authentication, shared database, application wiring, schema change, worker, full build or deployment formed part of this task. Real publication and capture verification remains a prerequisite for connection.
