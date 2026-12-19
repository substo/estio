# DearBuild 4.1 — Read routing status for one saved Library comment

Local task `t3/owner-routing-status` started at `b4bc9c48a7dcfe56044d3c3f130813a139c9b88e`. The [Product memory POST](../../app/api/build/product-memory/route.ts) has one new read. No UI, schema, settings, [filing endpoint](association-owner-api.md) or activation changed. Keep delivery disabled.

## Next UI handoff

1. Use the existing [access boundary](../../app/(main)/dearbuild/access-boundary.tsx) for an explicit lookup beside the [original observation](../2026-12-19-dearbuild/review-history-api.md). Send JSON to `POST /api/build/product-memory` on Estio. Send only `{"action":"read-review-note-routing","eventId":"abcdef01-2345-4678-9abc-000000000001"}`. Use the actual lowercase UUID v4. The 65,536-byte, strict UTF-8 and duplicate-member limits apply. Keep selectors out of headers and URLs.
2. Use [routingStatusRequest and routingStatusFor](../../lib/build/routing-owner-status-api.ts). Parse only HTTP 200 with `routingStatusFor(eventId, minimumRevision)`. Start at zero. Retain the highest known classification revision for this event, including any filing receipt. A JSON `null` means the note is unavailable. Clear the selection. Missing notes, other authors and other editions look identical.
3. Display `current` separately from `delivery`. Use `describeRoutingDelivery` for the attempt explanation. Resolve feature names only through an authorized comparison for the same note, feature ID and feature revision. Keep a stale or unknown comparison visible as requiring review. Never substitute a different feature or apply a historical result to the present choice.
4. Use the separate filing flow for corrections. Read status again after filing or removal. Discard delayed results on refresh, correction, close, selection change or session change. The revision floor alone cannot detect an older attempt or a late receipt at the same revision. Discard conflicting views and refresh them together.
5. Keep private state in memory only. Exclude it from logs, storage, analytics, shared snapshots, prompts and caches. Responses use `Cache-Control: private, no-store`. Stop requests and clear all private data on any 401 or 403, including late denials. Close Product memory on 404. Correct invalid input on 400. A 409 means the read conflicted with a writer. Offer a fresh read. Treat all other failures or malformed responses as unavailable.

## Response meanings

A non-null result has exactly `eventId`, `current` and `delivery`. A null `current` means no recorded classification. Otherwise it has the latest journal `revision`, explicit `disposition` (`idea`, `request` or `undecided`) and `target`. A null target records explicit removal at that revision. A filed target contains the saved feature `id`, its own `revision` and `comparison`.

- `matched` means the complete Library comparison still matches the saved digest and includes the exact feature revision.
- `stale` means the complete comparison changed or no longer contains that choice. Even another candidate can change the comparison.
- `unknown` means the comparison could not be established. Neither a saved choice nor a match proves current discussion access.

| Delivery state | Other fields | Meaning |
| --- | --- | --- |
| `unknown` | `reason: "no-evidence"` | No local inbox marker or attempt is visible. Earlier sends remain unknown. |
| `unknown` | `reason: "held"` | The marker exists without a recorded attempt. This cannot prove that nothing was sent. |
| `unknown` | `reason: "inconsistent"` | The attempt evidence conflicts or lacks a required binding. Reconcile independently. |
| `possible-send` | Attempt fields | The latest attempt has no terminal receipt. Time cannot resolve it. |
| `verified-rejection` | Attempt fields | The stored rejection applies only to that attempt. It gives no retry permission. |
| `confirmed` | Attempt fields | The stored confirmation applies only to that attempt. Keep the event closed to another send. |

Attempt fields are the positive `sequence`, `classificationRevision` and `relation`. Use sequence order even when timestamps tie. Only a rejected attempt can have a successor. A `current` result requires a filed request at that exact classification revision. A `superseded` result belongs to an earlier revision. For example, attempt 2 for revision 1 can receive confirmation after removal at revision 3. Revision 3 stays unfiled. Filing the original feature again at revision 4 still leaves confirmation at revision 1.

## Authority and hard limits

The [reader](../../lib/build/routing-owner-status.ts) uses [withLibraryReviewNote](../../lib/build/review-note-history.ts) with the original POST actor and pinned session. Require enabled owner memory, the production Estio origin and edition, a non-impersonating active Estio platform administrator, unrevoked pilot OWNER membership and original authorship. The filing key and a selected Location are unnecessary. One repeatable-read transaction covers the saved note, latest journal choice, comparison, inbox, attempt and receipt. The shared [comparison reader](../../lib/build/review-note-features.ts) now declares only the query method it uses. Its behavior is unchanged.

The reader checks the actual journal head before filtering by author or edition. It checks the direct predecessor. It tries the shared Build lock without waiting for a writer. Final account, membership, origin and edition checks hold locks through commit. The session check repeats after commit. A writer can commit between snapshot creation and shared lock acquisition. An independent append can become visible only on the next read. Changes invisible to all session checks can escape detection. Reauthorize any later operation separately.

Trust the [append-only inbox constraints and authorized evidence writers](routing-inbox.md). The reader checks the latest attempt, its exact filed request, immediate predecessor rejection when applicable and terminal receipt. It cannot certify upstream proof, reconstruct omitted sends or validate an entire restore. A missing receipt never permits replay. No discussion link is available. The local Talk binding cannot independently prove current identity and owner access.

The response excludes note and journal prose, discussion details, thread and attempt IDs, receipts, hashes, tokens, worker and policy data. The reader never accesses discussions, jobs or the queue. It writes no records and issues no commands. Delivery does not establish guidance, permission to edit, publication or verified behavior.

## Local verification

Use `python3 scripts/local-heavy-work.py status` before `python3 scripts/local-heavy-work.py run typecheck zsh -f <script>`. Follow [combined checks](../2026-12-19-dearbuild/combined-checks.md) through the legacy client export. Archive the staged tree with `git archive "$(git write-tree)"`. Keep the private home, dummy URLs, path and generator guards, private Prisma package copies and exit cleanup. Add the [pre-association client](association-owner-api.md#local-verification). Read dependencies from the canonical checkout when the task has no dependency link. Never generate through that link.

Run strict focused TypeScript with incremental output and emit disabled. Include routing, Review, Product memory, Product identity, operator recheck, the disposable fixture and both POST handlers. Run the following in the same private archive with fetch blocked and `set -e -o pipefail`.

```zsh
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{routing-*.test,review-note-association-api.test,review-note-association-api.db.test,review-note-association.db.test,review-note-association-storage.db.test,review-note-features.db.test,review-note-features-api.test,review-note-features-api.db.test,review-note-history.db.test,review-history-api.db.test,review-note-transaction.db.test,product-memory-api.db.test,product-memory.db.test,product-memory-store.db.test,project-access.db.test,operator-recheck.db.test}.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy}.test.ts
```

### Results

Code tree `603598567592f3dc4e319011e545828c07a1671c` passed **228 tests with zero skips**, strict targeted TypeScript 5.9.3, the [esbuild browser checks](../../lib/build/routing-owner-status-api.test.ts) and Git whitespace checks. Only this record changed afterward. Node 26.6.0 used disposable PostgreSQL 17.10 on private Unix sockets. All three private Prisma 6.19.2 schemas retained the existing unrelated `SetNull` warning. The scratch archive and clients were removed.

- The [handler fixture](../../lib/build/routing-owner-status.db.test.ts) used simulated Clerk and request context, real POST handlers and synthetic evidence. Another owner, a missing event and a Substo note returned null. Repeated reads preserved all 13 checked tables. Locking discussions, jobs and memory events did not prevent the read.
- A rejection inserted during a blocked lookup appeared on the next read. The second attempt stayed visible after a competing correction, stale comparison, changed thread and explicit removal. Delayed confirmation remained at classification 1 after refiling at 4. Damaged copies with a missing rejection or tied attempts gave unknown results.
- Session replacement, membership revocation and administrator demotion during a wait suppressed the result. No fetch ran in the fixture. The tests exclude real sign-in, production proxies, shared data, external proof, browser UI, T3, agents, providers, full builds and deployment.
