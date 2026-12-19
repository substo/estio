# DearBuild 2.4c2 — Pending decisions API

The private memory POST accepts `{"action":"pending-decisions"}`. The existing `DEARBUILD_OWNER_MEMORY_ENABLED=1` setting gates the action and stays off by default. The project comes from the original server-issued Estio administrator. The reader rechecks that account after body streaming and through the snapshot's final database check. Use the existing JSON, origin and body limits. Every response is private and no-store.

The response carries only verified references and coverage status. Reading it does not write memory, change Product, queue work or open a discussion. Preview continues to show accepted guidance while a later edit awaits review. [Memory request rules](memory-api.md) · [Pending reader](pending-decisions.md) · [Handler](../../app/api/build/product-memory/route.ts)

## Needs you handoff

1. Use the existing Product memory session to send the request when the owner opens the list or asks to refresh. Send the action alone. Validate HTTP 200 with `pendingDecisions`. Discard obsolete results after a refresh, disclosure or session change. [Browser contract](../../lib/build/pending-decisions-api.ts) · [Product memory session](../../app/(main)/dearbuild/product-memory.tsx)
2. Show an empty pending list only for `complete` with zero items. Show `truncated` with its first 32 verified references and a warning that more proposals exist. Show `incomplete` as unavailable coverage. It returns `reason: "limit"` or `reason: "evidence"` and has no items. Treat a malformed success or request failure as an unavailable list.
3. Use fresh Product data to match the permanent ID, kind, current node revision and applicable edition before showing a name. Keep Estio, Substo and shared `both` histories separate. Treat references as opaque identifiers and use plain text for review content.
4. On explicit selection, send `{"action":"read","target":item.target,"afterPosition":item.position-1}`. Require the returned target to match exactly. Check the first row's position, record ID, event ID, revision and proposal kind. Require `head: true` and `status: "draft"`. Stop and refresh on any mismatch. An accepted draft can still appear in history with `status: "draft"` and `head: false`.
5. Use that single history response for the proposed change, its original feedback and any active guidance with its own original feedback. Use the existing explicit review command with the exact current revision and event. A list reference conveys no review authority. [History and review contract](memory-api.md#read-a-page)

| HTTP | UI action |
| --- | --- |
| 403 or upstream 401 | Clear private state and drafts. Stop requests and ignore late results. |
| 404 | Close the memory surface and clear its private state. |
| 400 | Correct the invalid request. |
| 409 | Refresh Product and the pending list. Require a fresh selection before review. |
| 503 | Show unavailable coverage. Preserve unsent drafts within the authorized session. |

The route maps private denial, review and unavailable outcomes to the existing HTTP errors. Keep the existing access boundary and draft handling. [Error bodies](memory-api.md#errors-privacy-and-retry) · [Access denial](access-denial-view.md)

## Local checks

The task branch fast-forwarded to `8f233abc69883d3e61151c69015e32301aa4f74b` before edits. The [guarded setup](combined-checks.md) used the staged source, read-only dependency links and private copies of both Prisma packages. One isolated script generated both clients in scratch and removed the fixture on exit. The tests used in-process handlers, simulated Clerk and disposable PostgreSQL 17 on private Unix sockets.

Run the focused suite inside the guarded fixture with both clients prepared.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  lib/build/{pending-decisions.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,briefing-search.db,briefing-work.db,subject-briefing.db,subject-discussions.db,talk-history.db,talk-history,product-identity-store.db,operator-recheck.db,library-history,access}.test.ts
```

All 152 tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The first type check caught an inferred test header type. The final run used an explicit type and passed.

Both browser contracts bundled with esbuild. The bundle inputs excluded Prisma and the server readers. The strict check also passed a typed pending request through the existing Product memory session and access boundary signatures.

- The route tests cover disabled and denied requests, invalid scope and body input, and loss of authority during streaming or a database lock wait. A concurrent node change returns 409. A failed query returns 503. [Memory route tests](../../lib/build/product-memory-api.db.test.ts)
- The list tests compare exact references across Estio, Substo, shared history, a sibling feature and an assigned process. They cover empty, truncated and incomplete results. Repeated reads preserve memory events, nodes, links, controls, jobs and conversations. [Pending tests](../../lib/build/pending-decisions.db.test.ts)
- The review tests use `position - 1` with the exact target. They recover the pending edit, its original and the earlier active decision with its original. Acceptance makes the previous draft stale. Rename invalidates the old target. Preview keeps the accepted text and citations while the later edit is pending.

No live sign-in, interactive browser session, shared database, worker, full build, publication, release integration or deployment formed part of verification. Production database cost and signed-in UI behavior remain unverified. The registered checkout stays available with an unpublished commit.
