# DearBuild 2.2d2 — Name features and processes in Product

Local branch `t3/dearbuild-feature-identity-ui` fast-forwarded to `ffe61708c15f06a6f6268cf62fa4e7f169b2fda9` before edits. The registered checkout stays available for unpublished integration.

## First use

Open **The app → Studio → Library**. Check the existing features first. A work item can mention a page without a saved page link. The view separates those possible matches. Open a stored feature in Product and choose **Confirm feature**. A generated story, job title or inferred process has no confirmation action.

For a missing feature, choose **Describe missing feature** on the active page. Enter a name such as **Add source**. Describe its purpose, choose the area and edition, and review the details. This leaves the page description and draft intact. The [page command](feature-from-page.md) saves one feature and one directed page link together. An existing page feature blocks creation in an overlapping edition, even before the owner confirms it. The server rechecks inventory, route, edition, duplicates and authority. There is no override for a second feature in the same edition.

Choose **Assign process** in Product to inspect existing processes and name a separate one. This action attaches no files, scheduled work or inferred links. Use **Edit name and aliases** on a confirmed record. Its area and edition stay fixed. The previous name becomes searchable only with explicit approval. The editor sends additions only. The server keeps existing aliases and earlier keys private. Key entry stays in **Technical details**.

Review the relevant recent work and affected open Talk selections before approval. An earlier selection keeps its reviewed revision. Start a new discussion with the updated subject. The [Talk safeguards](talk-identity-ui.md) and [feedback recovery](memory-view.md) still apply. Naming starts no work and proves no delivery.

## Requests and recovery

The [access boundary](../../app/(main)/dearbuild/access-boundary.tsx) posts the reviewed [identity command](identity-api.md) to the current origin. A 404 closes naming for the document. Even an obsolete 401 or 403 clears the workspace. Neither owner switch changes.

The [identity session](../../app/(main)/dearbuild/identity-session.tsx) requires HTTP 200, the exact receipt schema, the submitted ID and the next revision. It reads the workspace again. The refreshed record must agree on ID, revision, kind, name, edition and area. Creation also checks purpose. Page creation checks the active page revision and directed link. Only this read can open the returned record for feedback or Talk. Product reveals it through local expansion and adjusts incompatible filters. A failed refresh after a receipt offers a read only.

A conflict requires a refresh and a fresh review. After an uncertain response, check the record and retry only the exact command. The page session retains the UUID and full payload across disclosure changes. A poll never retries a write. Changing the reviewed page blocks reuse on its new revision. If the ID is lost or the result remains unclear, stop for authorized reconciliation. Reload and denial discard session state.

## Local checks

Used the [scratch setup](combined-checks.md), the canonical dependency link, a disposable home, Node 26.6.0 and two private Prisma 6.19.2 client generations. Checked local heavy-work status and ran serially at reduced priority. The [offline helper](../../app/(main)/dearbuild/offline-browser.ts) came from the existing denial suite. Its original tests are unchanged. The [new tests](../../app/(main)/dearbuild/identity.browser.test.ts) render the real workspace and Form styles in headless Chrome with intercepted requests.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{access-denial.browser,identity.browser,status}.test.ts \
  lib/build/{features,product-links,product-map-identity,conversations,workspace-view,product-memory,library-history,product-identity-contract,product-identity,pages}.test.ts
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
git diff --check
```

The targeted configuration extends the repository configuration for all DearBuild UI and test files and the listed library tests. It enables strict checking and disables emit and incremental output.

The focused run passed 121 tests with zero skips. These include 14 new identity browser cases and 46 existing browser regressions. Strict targeted TypeScript and Git whitespace checks passed. Chrome checked empty, populated and filtered views, keyboard disclosure, focus return, long text and phone width. Additional offline inspection at 390 × 844 and 1440 × 844 covered the empty list, open Library editor and confirmed record. The field backgrounds and desktop form width were adjusted after inspection.

The identity tests checked the complete request payloads, explicit alias retention, empty additions on edits, separate process assignment, page overlap, changed revisions, removed pages and current Talk selections. Intercepted replies exercised disconnects, malformed receipts, mismatched IDs or revisions, missing links, failed refresh, conflict, disablement, edition and selection changes and late denial. The tests compared each intentional retry with its original command.

## Limits

All responses were synthetic. Signed-in sessions, physical phones, screen readers and the full database-backed owner rehearsal remain open. The [reader and rollout gates](identity-api.md) still apply. No backend changes, live requests, database access, worker, full build, push, release integration or deployment formed part of this check.
