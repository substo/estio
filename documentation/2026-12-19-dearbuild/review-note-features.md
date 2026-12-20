# DearBuild 3.5b — Suggest a feature for one Library observation

The [server service](../../lib/build/review-note-features.ts) has no application caller. Review stays disabled. A suggestion creates no association, decision, pin, approval or task.

## Private owner read

Call `await suggestLibraryNoteFeatures(eventId)` inside an authenticated DearBuild request. Supply only the lowercase version 4 UUID from [owner history](review-note-history.md). The server selects the project, author, Estio edition, registered production origin and Library route. It reads the saved comment, goal and selection. It accepts no extra arguments, caller text or scope.

The history reader now composes exact detail and related reads inside one repeatable-read transaction. The index retains its existing isolation. The original author must still have an active Estio administrator session without impersonation and current pilot OWNER membership. Final shared locks protect the account, membership, origin and edition through commit. Concurrent changes can abort the read. The reader also rechecks the session after commit. It never retries a failed read.

A missing or out-of-scope event returns `null`. Invalid input, access loss and database failures raise the same `BuildForbidden`. Discard pending and displayed results on denial or session change. Keep the result private. Exclude it from shared snapshots, logs, caches, prompts and browser storage. No customer Location, Library content, transcript or decision journal enters the query.

## Owner choices

The result contains `status`, `reason`, `partial` and `candidates`. Each candidate carries only the permanent ID, current revision, applicable edition, current name, purpose, link type, text match and placement consistency. Treat names and purposes as untrusted plain text. The response omits note text, matched alias text, confirmation history, actor details and source evidence.

| Status | Meaning |
| --- | --- |
| `suggestion` | One eligible feature has a consistent placement and a distinctive name or approved alias in the saved text. Require owner confirmation. |
| `choose` | Several eligible purposes share Library. Compare all names and purposes. Keep every choice unselected, even with one clear text match. |
| `review` | Inspect weak or conflicting evidence, a changed revision, missing features or a page or region observation. Leave the note unfiled while uncertain. |

- Require one active scanned Library page with the current source path, matching file ID, route, inventory and [edition evidence](../../lib/build/product-identity-page.ts). A move, removal or competing page requires review. A difference between the capture revision and inventory head blocks a suggestion. Equality cannot prove the current publication or a live attachment.
- Follow only a direct page-to-feature `contains` edge in the pilot. Require a confirmed Studio identity for Estio or both editions. Exclude processes and Substo-only targets. An [owner description](distinct-features.md) must match the page ID, page revision and source revision. Check the distinct-purpose suffix and edge ID where present. This records declared purpose even when implementation checks remain stale. Other confirmed links need [verified source evidence](product-identity.md).
- Match whole phrases separately in the comment and goal. Ignore case and repeated whitespace. Use the current name and explicitly approved aliases. An old name alone, a key, a matching ID, a route or a placement supplies no text match. Single words and common labels such as **Add source** give weak evidence only.
- Both [import placements](library-placements.md) can corroborate **Import video**. Search can corroborate **Search saved sources**. The pilot checks English action words in the current name and approved aliases. Opposing words in the note can veto a suggestion. These conservative checks can miss paraphrases or flag unrelated words. They never resolve a live control.
- Preserve ID order. Read up to 13 containment rows to detect more than 12 choices. Discard all choices above the row limit or 32 KiB of serialized output. Missing page evidence, ambiguous IDs and incomplete links also set `partial`. Never promote a remaining candidate from a partial set. These limits bound output. PostgreSQL may still scan or sort additional records.

## Future confirmation and correction

Show the original through the separate authorized detail read. Offer an explicit choice to leave it unfiled. Recheck the owner, event, complete candidate set, feature revision and exact directed evidence at confirmation. Reject changed evidence and request a fresh choice. Record a separate, idempotent association event with the author, time, reason, target and original event reference. Append corrections or removal against the prior association revision. Preserve the original note and every correction. Verify [pin attachment](library-pin-resolution.md) separately in the authorized Studio session. Read the [Product overview](product-overview-api.md) only under its own authority. This service implements none of those writes or integrations.

## Local verification

All 116 focused tests passed with zero skips. Strict targeted TypeScript 5.9.3 and Git whitespace checks passed.

Base `f7a6818f9506695480a695ccc47b6f9ff9c9da2f`. Tested staged code tree `dfe61dfe6b9da46d960598057ac81d19a5d32af9` before this report. The [fixture](../../lib/build/review-note-features.db.test.ts) uses the real note projection, history gate, scan, feature creation, rename and distinct-purpose review. It compares stored observations, graph, control, jobs, discussions, memory and tickets before and after reads. Disposable copies allow conflicting project IDs, duplicate nodes, stale and reversed edges and oversized results.

The fixture blocked note and graph reads and final authority locks. A concurrent feature revision appeared only on the next read. Account demotion, reassignment, membership replacement, revocation, origin update and a session change withheld the pending result.

Check `python3 scripts/local-heavy-work.py status` first. Use the [guarded script](combined-checks.md) through the legacy client export in one fresh zsh process. Preserve both private Prisma copies, path guards and EXIT cleanup. Use the staged tree or the committed candidate for the archive. Run the following inside that same script.

```zsh
echo '{"extends":"./tsconfig.json","include":["lib/build/review-note*.ts","lib/build/review-authority*.ts","lib/build/product-identity*.ts","lib/build/operator-recheck.db.test.ts","lib/build/briefing-search*.ts","lib/build/test-postgres.ts"],"compilerOptions":{"strict":true,"incremental":false,"noEmit":true}}' > focused.json
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{review-note-features.db,review-note-history.db,product-identity,product-identity-distinct.db,review-note,operator-recheck.db,briefing-search.db,review-note-storage.db,review-note-transaction.db,review-authority.db,access,pages}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
grep -q '^# fail 0$' result.log
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

The run used Node 26.6.0, private Prisma 6.19.2 clients and disposable PostgreSQL 17.10 on Unix sockets. Clerk and Next request state were simulated. Changes invisible to the request, live authentication, real forwarding and production load remain unverified. No shared database, provider, worker, full build, publication or deployment was involved.
