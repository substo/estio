# DearBuild 3.5a — Read my Library observations

The [server service](../../lib/build/review-note-history.ts) supports a future private DearBuild owner view. It has no application caller. Review stays disabled. This change adds no route, API, interface, storage, session action or worker operation.

## Future owner interface

Use these calls only inside an authenticated DearBuild request. Keep the results out of shared workspace snapshots, prompts, logs, caches and browser storage.

| Call | Result |
| --- | --- |
| `recentLibraryReviewNotes()` | Returns `{ items, partial }`. Each item contains only `eventId`, `recordedAt`, `kind` and nullable `placementKey`. |
| `readLibraryReviewNote(eventId)` | Accepts one exact lowercase UUID v4. Returns one [normalized note](review-note.md) with its original comment, optional goal, selection, event ID, UTC insert time, edition, origin, environment and captured release revision and build ID. |

Show the most recent 20 references in descending order of insert time. The event ID breaks ties in descending order. Database insert time does not establish commit order. The query takes one extra reference to detect a partial result. If `partial` is true, tell the owner that older notes exist. This version has no paging or text search. An exact lookup can still find an older event. The limit bounds disclosure and transfer. PostgreSQL may still sort the author's matching rows.

Load prose only when the owner chooses a reference. Render it as untrusted plain text. Preserve line endings, whitespace and Unicode. Element points use normalized ratios. Regions keep integer edges in the original frame. Page selections remain explicit. A label or Product rename cannot change the saved placement key.

The capture describes an earlier observation. It establishes no current attachment, feature identity, behavior, implementation status or permission. Follow the [pin checks](library-pin-resolution.md) separately before display in Library. Keep uncertain targets unattached. Save any future correction separately. Do not start work or share the note.

## Access and failure

- The [operator gate](../../lib/build/project-access.ts) selects the private pilot. Each call requires a current, active Estio Clerk session without impersonation, an Estio platform administrator and unrevoked pilot OWNER membership. Only the original internal author can read the note. Another owner cannot use its ID.
- Require the exact Estio host, matching forwarded host and HTTPS protocol, and same-origin or direct navigation Fetch Metadata. Check any supplied Origin and forwarded port. Require `DEARBUILD_REVIEW_ENVIRONMENT=production`. Match the registered `https://estio.co` origin and Estio edition in that project. Both queries filter by project, author, origin, environment, edition and exact `/studio/library` route.
- The [operator check](../../lib/build/store.ts) verifies authority before reading and locks the account before commit. The service compares the account, membership version, origin and edition before and after the query. Final shared locks protect these rows through commit. Replacement or revocation during a wait denies the result. A fresh request evaluates current membership again. Unrelated row changes can also require a new read.
- Missing and out-of-scope events both return `null` to an authorized caller. An empty index returns `{ items: [], partial: false }`. Invalid input, denial and database failures raise the same `BuildForbidden` without private details. Clear the view on denial. Discard delayed results on session changes. A future adapter must verify the request and send private, no-store responses.
- This is private pilot product feedback. The observation has no Location or customer record. The DearBuild read needs no Location, Review ticket or capture switch. Keep all [Library session requirements](review-grant.md) for Library operations. Never use this read as a Studio access check.

After Review ends, a new authorized owner session can read history. [Receipt recovery](review-note-transaction.md) still requires the original live Review session, exact submission bytes and matching capture. Reading history cannot verify a retry or reissue a receipt. Request, capture and source digests remain private. A revision and build ID alone cannot identify the exact publication or prove what currently serves.

## Local verification

Base `26b6307489d8008272f4773beabfbf9b3b30ad45`, branch `t3/private-library-note-history`. All 82 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed.

- The [history tests](../../lib/build/review-note-history.db.test.ts) saved a synthetic observation through the real transaction. End removed the ticket. A fresh session failed to replay the receipt. The owner read the original prose and placement after a simulated reload and Product rename with no selected Location.
- A tied timestamp at the 20-item boundary preserved deterministic order and the partial flag. A separate exact lookup found the older event. PostgreSQL showed that the list query omitted prose and both queries omitted private digests.
- The tests blocked queries and final locks during access changes. They covered replacement under the same membership key, demotion, revocation, session change, foreign origin, edition and author. A second synthetic project in the disposable cluster reused the same event ID. It could not shadow the pilot note.
- The separate [offline browser tests](../../tests/dearbuild-picker/library-pin.browser.test.ts) checked reload, renamed controls and placement resolution. They did not call the history service. Clerk, Next request state and release evidence were simulated. Request checks cannot detect a Clerk revocation invisible to that request. Live authentication, forwarding, database privileges and signed-in page integration remain unverified.

Check `python3 scripts/local-heavy-work.py status` first. Use the [guarded script](combined-checks.md) through the legacy client export in one isolated zsh process. The test used the staged Git tree. Use `HEAD` for the committed candidate. Keep both client generations inside the guard with private package copies and EXIT cleanup. Replace the remaining commands inside that script with the following.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/review-*.ts","lib/build/test-postgres.ts","lib/build/operator-recheck.db.test.ts","tests/dearbuild-picker/library-pin.browser.test.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-history.db,review-note-transaction.db,review-note-storage.db,review-note,review-authority.db,review-grant.db,operator-recheck.db}.test.ts \
  tests/dearbuild-picker/library-pin.browser.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

The run used Node 26.6.0, private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 on Unix sockets. No shared database, live request, worker, full build, release integration or deployment was involved.
