# DearBuild 2.3c2b — Propose and review guidance in Product

Local branch `t3/product-memory-review` starts at `ffe61708c15f06a6f6268cf62fa4e7f169b2fda9`. The registered checkout stays available for unpublished integration. The [owner memory API](memory-api.md) remains disabled by default.

## Owner steps

1. Open **Decisions and feedback** on a confirmed Product record. Check the name, area and edition. Shared history, Estio and Substo each have separate guidance.
2. Open an original under **Original feedback**. Choose **Propose goal** or **Propose decision**. Enter the proposal and reason. Choose **Save proposal**.
3. To change guidance, choose **Propose edit** on the latest version. You can cite another original from the same page. Check its full text and reason before saving. An edit replaces a pending draft but leaves active guidance in place. After dismissal, find the latest version under **Earlier revisions**.
4. Choose **Review proposal** under **Pending changes**. Compare the proposed and current versions, their reasons and each original. Enter a review reason. Accept the first proposal, replace the current version or dismiss the proposal. Dismissal leaves any current guidance in place.
5. Check later pages if the history continues. A new event can appear beyond the page you opened.

The [Form controls](../../app/(main)/dearbuild/memory-review-form.tsx) open in the selected row. Escape closes the editor and returns focus to its button. A review only changes Product memory. It grants no permission to start work.

## Checks and recovery

The [history view](../../app/(main)/dearbuild/product-memory.tsx) uses the existing workspace request and denial boundary. Before each review it reads the draft page again at its original cursor. The [page checks](../../app/(main)/dearbuild/memory-page.ts) validate the selected target, version order, current acceptance and original references in that response. The [review checks](../../app/(main)/dearbuild/memory-review.ts) require the same latest draft in the page items. Both versions and their sources must match the selection. Only the fresh response supplies the comparison. The two sources can differ.

- An invalid request requires a correction. A conflict refreshes Product and the exact history if the confirmed target still matches. Review the refreshed version before acting.
- Unsent text stays in page memory for that subject, edition, node revision, action and event. Reopen the same version to continue. After a change, the old text stays available for copying. It never fills a different version automatically.
- A lost, invalid or unexpected receipt leaves the outcome uncertain. Check history or deliberately retry the same request on the same target. A changed node revision requires reconciliation. An exact journal event can settle the outcome even after later changes. If that page also contains the earlier draft or acceptance, its immutable fields and original must match. A valid receipt triggers a fresh read. Only a validated page can show current guidance.
- Disablement closes memory for the page. A 401 or 403 clears the workspace, including unsent words. Late successful responses cannot reopen it or trigger another request.

## Local verification

Used the [isolated recipe](combined-checks.md) with Node 26.6.0, the canonical dependency link, a temporary home and private Prisma 6.19.2 clients. Client generation ran with network access blocked. The temporary source copy included the changed files. Database tests used disposable PostgreSQL 17.10 clusters on private Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{access-denial.browser,status}.test.ts \
  lib/build/{features,product-links,product-map-identity,conversations,workspace-view,product-memory,library-history,product-memory-api.db,product-memory-store.db,product-memory.db,access,operator-recheck.db,project-access.db}.test.ts \
  lib/auth/{host-brand,host-routing-policy,estio-public-site-policy}.test.ts
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 189 focused tests passed with zero skips. They include 57 browser cases. Strict targeted TypeScript and Git whitespace checks passed.

The [browser fixture](../../app/(main)/dearbuild/access-denial.browser.test.ts) rendered the actual React views and Form styles in Chrome at 1440 × 844 and 390 × 844. It intercepted requests and used synthetic data. Eleven added cases cover goals and decisions, both editions, edit sources, dismissal, supersession, duplicate clicks, keyboard focus, narrow layouts and cross-page review. They also cover missing or changed citations, changed draft and acceptance IDs, an intervening edit, rename, and lost or malformed receipts. Recovery cases check exact retry, contradictory history, selection changes, disablement, denial and late responses.

The targeted compiler configuration includes the DearBuild UI and tests, product memory modules, the listed tests and their imports. It extends the project settings with strict mode and disables emit and incremental output.

Signed-in acceptance through middleware and the real handlers remains open for 2.7b. The browser and database checks ran separately. Real devices, screen readers and large histories remain unverified. No shared database, credentials, worker, live service, full build, push or deployment was used.
