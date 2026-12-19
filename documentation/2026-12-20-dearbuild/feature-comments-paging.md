# Older Filed comments · 3.5e3

Local server change on reviewed base `994e232fadf2e85154b3c1f56a008cc021685589`. The [existing view](feature-comments-view.md) still requests the first 20. The [private Product memory POST](../../app/api/build/product-memory/route.ts) keeps the original response, including the combined `partial` flag, when the request omits `after`.

## Contract for 3.5e4

Use the existing session and access boundary. Send `after: null` for the first page. Send the previous response's `next` string for the next older page. Keep incoming cursors in session memory for back navigation. Keep them out of URLs, logs, persistent storage, prompts and shared data.

```json
{"action":"feature-comments","target":{"id":"feature-add","revision":6,"app":"estio"},"after":null}
```

Validate with [featureCommentsRequest](../../lib/build/feature-comments-api.ts). Require HTTP 200 and parse with `featureCommentPageFor(target, after)`. Check the active session, request and Product selection before use. The strict result contains only `target`, `status`, `items`, `after`, `next` and `incomplete`. References keep the [original fields and review rules](feature-comments.md).

- `after` echoes the incoming boundary. A non-null `next` means the reader saw another matching candidate. The next page can be empty. Stop at null. Never estimate a total.
- `incomplete` means the reader withheld one or more references in this window. Show the warning even when `next` is null. An empty window has status `unknown`. Allow continuation even when the reader withheld all 20.
- To select a row, repeat the same request with that page's **incoming** `after`. Parse with `featureCommentPageFor(target, after, selected)`. This requires all six reference fields to match. Reject a changed or displaced row. Refresh and require a new selection. Keep the highest observed classification revision checks across both views.
- Then check the original and the latest routing status as in [Filed comments](feature-comments-view.md). Keep historical and stale comparisons marked for review. Continue to honor late denials. On 409, discard cursors, refresh Product and reselect. Malformed input returns 400. A changed or unavailable cursor binding returns 409. Access and disabled responses retain the existing 403 and 404 handling.

## Read and concurrency limits

The [reader](../../lib/build/feature-comments.ts) uses the existing original-author session and project gate, shared ledger lock and confirmed Studio feature checks on every request. It selects the latest journal revision before matching the filing. It orders by original millisecond observation time and event ID, both descending with PostgreSQL C order for ties. An exclusive pair comparison resumes after the last examined candidate. Removal or correction of that boundary does not shift the cut. The query returns at most 21 candidates. The database can still inspect many observations.

The server encrypts the boundary with an instance-local AES-GCM key. It binds the cursor to the original owner, session, project, Library scope, edition and exact Product selection. The token grants no access. Restart or a change of server instance requires a fresh first page. The filing key is unnecessary.

Each request observes current data independently. A new or refiled entry before a boundary needs a refresh to appear. A later correction or removal can change any page. Replaying a page can produce a different continuation token. Discard downstream pages after refresh. The reader relies on immutable observations and the journal constraints. It checks the head and direct predecessor and cannot verify an entire restored history.

## Local verification

Staged code tree `2727f3a3f47463d01886b732d313963bc91bf8fc` passed **124 tests with zero skips**, strict focused TypeScript and Git whitespace checks. Only this handoff changed afterward.

- The [handler fixture](../../lib/build/feature-comments.db.test.ts) traversed 45 tied observations in groups of 20, 20 and 5. It checked the original detail and compared 13 tables across repeated reads. It added a newer note, removed the boundary, moved another row and checked selection after correction, refiling and removal.
- A damaged middle page withheld all 20 references and still advanced. A final page withheld contradictory heads and an invalid disposition without reporting more results. Other checks covered tampering, scope injection, a second owner, session replacement, revocation during a wait, wrong target, changed revision, missing confirmation and wrong edition.
- The [contract tests](../../lib/build/feature-comments-api.test.ts) rejected mixed pages, altered references, unsafe fields and invalid cursor shapes. They bundled the browser contracts without server dependencies.

Run `python3 scripts/local-heavy-work.py status` before `python3 scripts/local-heavy-work.py run typecheck env -i PATH="$PATH" zsh -f <script>`. Follow the [private archive setup](../2026-12-19-dearbuild/combined-checks.md) with the staged tree, a disposable home, dummy URLs, private copies of both Prisma packages and exit cleanup. Use [all five schemas](guidance-consent-storage.md#local-checks). Check the sole generator, exact outputs and resolved paths before each validation and generation. Reject linked Prisma paths. Export the private clients and PostgreSQL tool directory. Block Node fetch.

```zsh
suites=(lib/build/{feature-comments-api,feature-comments.db,routing-owner-status-api,routing-owner-status.db,review-note-association-api,review-note-association-api.db,review-note-history.db,review-history-api.db,product-memory-api.db,product-memory.db,project-access.db,operator-recheck.db}.test.ts lib/auth/{dearbuild-product-routing,host-routing-policy}.test.ts)
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap "$suites[@]"
```

Include the suites, feature comment modules, existing Filed comments view and fixtures, Workspace, Product memory bridge, middleware and both POST handlers in strict TypeScript. Disable emit and incremental output.

Node 26.6.0, TypeScript 5.9.3, Prisma 6.19.2 and PostgreSQL 17.10 ran locally. All schemas retained the existing `SetNull` warning. The scratch archives were removed. The tests used simulated authentication and disposable private Unix sockets. They exclude live services, shared data, actual browser navigation, production performance, T3, agents, providers, full builds and deployment.
