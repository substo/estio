# Find saved Library comments from a Product feature

Local candidate on `t3/feature-comment-index` from `d0bba04dad457e899226d4f73a036d4e09efefe6`. The [private Product memory POST](../../app/api/build/product-memory/route.ts) adds one read. No UI, schema, switch, write operation or new permission changed.

## UI handoff

1. Offer **Filed comments** on one confirmed Studio feature in Product. Require the Estio selection for a shared feature. Keep the return path and unsaved Product edits. Load on explicit open or refresh only.
2. Use the existing [Product memory session](../../app/(main)/dearbuild/product-memory.tsx) and [access boundary](../../app/(main)/dearbuild/access-boundary.tsx). Send JSON to `POST /api/build/product-memory` on Estio. Use the permanent ID and current node revision. Keep selectors out of URLs and headers. Strict UTF-8, unique members and the 65,536-byte limit apply.

```json
{"action":"feature-comments","target":{"id":"feature-add","revision":6,"app":"estio"}}
```

3. Use [featureCommentsRequest and featureCommentsFor](../../lib/build/feature-comments-api.ts). Validate the request before sending. Accept HTTP 200 only. Parse the entire result with `featureCommentsFor(target)`. Require the current selection, session and request to still match.

```json
{"target":{"id":"feature-add","revision":6,"app":"estio"},"status":"filed","partial":false,"items":[{"eventId":"abcdef01-2345-4678-9abc-000000000001","recordedAt":"2026-12-19T13:00:00.123Z","classificationRevision":1,"featureRevision":5,"disposition":"idea","relation":"historical"}]}
```

4. Show the observation time, disposition and saved feature revision. Distinguish ties by list position. Keep the event ID internal. Use **Historical revision · Review required** for `historical` and **Review required** for `review`. Even at the same revision, the page, links or another candidate can change. Neither label verifies the current comparison.
5. A `filed` list contains at least one saved choice. An `unknown` list has no usable reference. Other comments may exist. Always show a limit or missing evidence warning for `partial: true`, even with no items. Never infer an exact count.

## Open and reconcile one comment

- On explicit selection, repeat the index read for the same Product target. Require the same event, observation time, classification revision, disposition, saved feature revision and relation. If it drops out or changes, refresh the list and require a new selection.
- Use [read-review-note](../2026-12-19-dearbuild/review-history-api.md) with only the event ID. Parse with `reviewNoteDetail`. Require the event ID and original timestamp to match. Never require membership in the recent 20. Render original prose as plain text with whitespace preserved.
- Before displaying the filing with that detail, recheck [read-review-note-routing](routing-owner-status.md). Use `routingStatusFor(eventId, minimumRevision)` with the highest known classification revision, including this item and any receipt. Require the same head revision, disposition, feature ID and saved feature revision. Keep stale or unknown comparisons marked for review. A historical revision remains historical. Keep delivery evidence separate.
- A null detail or status, removal, mixed results or changed target invalidates the selection. Drop the combined view and refresh. Each response is a separate observation. No sequence of reads guarantees a later operation will see the same data.
- Use [Review filing](association-owner-view.md) separately for corrections. Invalidate affected lists after any change or uncertain submission. Recheck both the former and new feature when next opened. A recovered receipt acknowledges one change only. Never move a row from a receipt, suggestion, discussion or delivery result.
- Discard late successes after refresh, close, correction, selection change or session change. Honor even late 401/403 responses through the access boundary. Stop requests and clear private state. Close memory on 404. Correct malformed input on 400. Refresh Product and reselect on 409. Treat transport errors, malformed successes and other failures as unavailable. Keep data only in session memory, outside logs, analytics, caches, prompts and shared snapshots.

## Authority, concurrency and limits

The [reader](../../lib/build/feature-comments.ts) uses the [original author gate](../../lib/build/review-note-history.ts). Require enabled owner memory, matching Estio production headers, a pinned active Clerk session without impersonation, Estio platform administrator and unrevoked pilot OWNER. A fresh gate can veto the original POST actor. The read needs no filing key, selected Location, Review ticket or worker.

A read-committed transaction tries the shared Build advisory lock. A participating writer already holding the exclusive lock causes a 409. Subsequent statements see prior commits. A shared row lock holds the exact confirmed Estio or shared Studio feature through commit. Missing, invalid and stale selections return 409. The final account, membership, origin and edition checks compare versions and lock the rows through commit. The session check repeats after commit. The existing history gate maps failed authority checks and database exceptions to private denial. Changes invisible to all session checks can escape detection.

One statement scopes original Library observations by project, author, edition, origin, environment and route. For each event it reads the highest journal revision before testing author, edition or feature. It checks the Library page ID, revision range from first confirmation, head uniqueness and direct predecessor. It never uses names, prose, suggested candidates or receipt timestamps. The index reads no comment, goal, reason, outcome, discussion or delivery records.

Return at most 20 matching heads by original observation time descending, then event ID descending in PostgreSQL C order. Read one extra for overflow. Withhold inconsistent references in that window and mark the list partial. No cursor or total is available. The database can inspect many original notes. An independent append after the statement snapshot appears only on another read. Trust the [append-only journal and its writers](../2026-12-19-dearbuild/review-note-association-storage.md). This read cannot certify a full restore or reconstruct an omitted revision.

## Local verification

Staged code tree `f6168e24286ed927cfe188d47de62c52001250ab` passed strict focused TypeScript, Git whitespace checks and **209 tests with zero skips**. Only this record changed afterward. The [browser contract tests](../../lib/build/feature-comments-api.test.ts) bundled both client entry points with esbuild and rejected mixed selections, unsafe fields, bad ordering and false freshness.

The [handler fixture](../../lib/build/feature-comments.db.test.ts) used the real Product memory and filing POST handlers with simulated Clerk and Next request context. It used synthetic data on disposable PostgreSQL 17.10 over private Unix sockets.

- An older observation behind 25 newer notes appeared under the selected ID. Its words named the other candidate. Exact detail preserved the original text. A second owner saw only their own filing.
- Another candidate changed the comparison. A rename and missing edge preserved the historical reference. A correction removed the former reference. Removal and recovery of receipt 1 left both lists empty. Refiling used classification 4.
- The 20-item boundary, tied timestamps, overflow and subsequent correction produced stable lists. Damaged copies tested foreign heads, edition isolation, impossible revisions, wrong page, duplicates and a missing predecessor.
- The handler returned conflict during a competing ledger lock. Session replacement, membership revocation and administrator demotion during a blocked read suppressed the result. Repeated reads preserved all 13 checked tables. Locking control, edges, discussions, jobs, memory and routing tables did not block the index.

### Reproduce

Run `python3 scripts/local-heavy-work.py status` before `python3 scripts/local-heavy-work.py run typecheck env -i PATH="$PATH" zsh -f <script>`. Use the [guarded private archive](../2026-12-19-dearbuild/combined-checks.md) with the staged tree or committed candidate. Keep a private HOME, dummy URLs, path checks and exit cleanup. Use the canonical dependencies as the read-only source if the checkout lacks its dependency link. Copy both Prisma packages privately. Include the legacy and [pre-association](association-owner-api.md#local-verification) clients. Require their exact output paths and no override for the current client. Validate and generate all three inside the Python guard. Export both older client paths.

Run strict TypeScript with no emit or incremental output. Include the new files, Review, Product memory, Product identity, routing status, subject discussions, operator recheck, PostgreSQL fixture, Workspace, middleware and both handlers. Run these commands in the same private archive with `set -e -o pipefail`.

```zsh
echo 'globalThis.fetch = async () => { throw new Error("Offline fixture"); };' > offline.cjs
nice -n 18 node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{feature-comments-api.test,feature-comments.db.test,routing-owner-status*.test,review-note-association-api.test,review-note-association-api.db.test,review-note-association.db.test,review-note-association-storage.db.test,review-note-features.db.test,review-note-features-api.test,review-note-features-api.db.test,review-note-history.db.test,review-history-api.db.test,review-note-transaction.db.test,product-memory-api.db.test,product-memory.db.test,product-memory-store.db.test,project-access.db.test,operator-recheck.db.test,subject-discussions.db.test}.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy}.test.ts | tee result.log
grep -q '^# skipped 0$' result.log
```

Node 26.6.0 and TypeScript 5.9.3 used private Prisma 6.19.2 clients. All schemas retained the existing unrelated `SetNull` warning. The exit trap removed the archive and clients. The checks exclude browser UI, live sign-in, production proxies and performance, shared data, T3, agents, providers, full builds and deployment.

## Integration with filing and Next.js

Local candidate `7ea9951f` includes the index from `1b5f73f7`. All 211 focused tests and five stock Next.js fixture tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The task checkout remains clean, registered and unpublished for integration. It had no application build output.

The private archive included the [two-route Next.js fixture](../../tests/dearbuild-association/runtime.test.ts), [filing journey](../../app/(main)/dearbuild/filing-owner-journey.browser.test.ts) and [comparison journey](compare-owner-journey.md). The following additional assertions ran only in the archive.

1. After filing the first idea through Next.js, request the index with the same Estio feature ID and revision. The author received one reference with the original timestamp. Its relation required review. A second owner received an empty result. Missing forwarding and simulated sign-out returned 403. A changed target revision returned 409.
2. In the browser journey, query both features through the Product memory handler after every change. Check each event ID and classification revision. Both features must return an empty list after removal. Repeat the check immediately after recovering the lost first receipt.

| Filing revision | Import a video URL | Search saved sources |
| --- | --- | --- |
| 1 and 4 | One reference | Empty |
| 2 and 5 | Empty | One reference |
| 3 and 6 | Empty | Empty |
| 3 after retrying change 1 | Empty | Empty |

The browser exercised the filing controls. The test read the index through the handler separately. The Product view still needs its own acceptance test. These runs used simulated authentication and a loopback listener. They did not use a production proxy.
