# Filed comments in Product

Implemented on `t3/feature-comments-view` from reviewed candidate `7ea9951fa3abc8ebcb81ebdb3182e1b279c1c921`.

Open an owner-confirmed Studio feature in Product. Choose **Estio** in the App filter for a shared feature. Open **Filed comments** to read the references for that feature and revision. Select a row to check its original comment, any original goal, and the saved filing. Use **Back to filed comments** to return to the row. Close the dialog to return focus to **Filed comments**. Open Product forms retain their drafts.

The [Form dialog](../../app/(main)/dearbuild/filed-comments.tsx) lists observation time, disposition and saved feature revision. Row positions distinguish time ties. A partial result can reflect a lookup limit or missing evidence. An empty result leaves other filings unknown. A historical reference always requires review. A current revision also requires review until a routing read matches the saved comparison. The optional **Delivery evidence** disclosure describes the attempt and its applicable classification.

## Checks before displaying the original

The [Product memory session](../../app/(main)/dearbuild/product-memory.tsx) sends strict JSON over the existing POST transport. Opening or refreshing loads the index. Selecting a row checks the index again. It requires the same event, original time, classification, disposition, feature revision and relation.

The original lookup checks the event and time directly. It can therefore retrieve an observation outside Saved comments' recent 20. The view then checks the exact routing head and target. A removed assignment, a correction or conflicting evidence clears the selection and requires a fresh choice. A Product conflict refreshes Product and requires the owner to reopen the feature's current view.

Product and Saved comments share the highest validated classification revision for each event in the Workspace session. A removal seen in **Check delivery** excludes the older assignment from the Product index. The existing filing transport contributes review and receipt revisions, including valid receipts that arrive after the dialog closes. A filing submission and its settlement invalidate the displayed index. If a submission is pending, wait for the response and refresh the index. An uncertain reply can still have saved a change. Each feature reads its own index on the next open. [Session observations](../../app/(main)/dearbuild/filed-comment-observations.ts)

Requests share the Workspace access signal. Close and refresh discard obsolete results. Late access denial clears the Workspace. A 404 on these reads closes Product memory for the session. These reads provide separate observations. A correction can commit after the last check. Use the existing **Review filing** flow for changes.

## Local verification

The [offline Chrome checks](../../app/(main)/dearbuild/filed-comments.browser.test.ts) exercise 1440 × 844 and 390 × 844. They cover keyboard opening, focus containment and return, populated and empty lists, partial evidence, tied times, exact prose, unsent Product forms, rename, superseded delivery, removal, mixed results and late denial. They also check the request sequence and viewport overflow.

The [real-handler journey](../../app/(main)/dearbuild/filed-comments-owner-journey.browser.test.ts) passes captured requests through middleware and POST handlers. It uses simulated Clerk, synthetic data and disposable PostgreSQL on private sockets. It checks a comment behind 25 newer observations, a rename, a correction between reads and explicit removal. It also checks a filing with an uncertain reply and access revocation after close. State comparisons check the read-only journeys against the fixture tables.

Staged code tree `a20d5df2f1724f73ccfdd86870076729a3461d00` passed **272 tests with zero skips**, strict targeted TypeScript 5.9.3 and Git whitespace checks. This handoff is the only file added after the run. The checks used Node 26.6.0, Chrome 159.0.8154.108, PostgreSQL 17.10 and Prisma 6.19.2. The schemas reported the existing `SetNull` warning. The scratch archive and generated clients were removed.

### Reproduce

Run `python3 scripts/local-heavy-work.py status`. Run the check script with `python3 scripts/local-heavy-work.py run typecheck env -i PATH="$PATH" zsh -f <script>`.

Use the [combined check setup](../2026-12-19-dearbuild/combined-checks.md) with a staged or committed Git archive. Use a private home, dummy database URLs and an exit trap. Copy Prisma packages privately from the canonical dependencies. Validate and generate the current, legacy and [pre-association](association-owner-api.md#local-verification) clients inside the path guard. Check each schema's expected output. Add `--disable-gpu` to `offline-browser.ts` in the scratch archive.

Run strict focused TypeScript with emit and incremental output disabled. Include Workspace, the request bridge, middleware and the test entry points below. Block fetch in Node. Set `DEARBUILD_TEST_PG_BIN` to the PostgreSQL 17 tools and export both older client paths.

```zsh
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{filed-comments,filed-comments-owner-journey,access-denial,filing-owner-journey,review-note-filing,review-note-features-view,saved-comments,compare-owner-journey,product-overview,identity,distinct-features}.browser.test.ts \
  lib/build/{feature-comments-api.test,feature-comments.db.test,routing-owner-status-api.test,routing-owner-status.db.test,review-note-association-api.test,review-note-association-api.db.test,review-note-association-storage.db.test,review-note-history.db.test,review-history-api.db.test,product-memory-api.db.test,product-memory.db.test,product-memory-store.db.test}.ts \
  lib/auth/{dearbuild-product-routing,host-routing-policy}.test.ts
```

Check for zero skips and run Git whitespace checks. The local browser and handler checks exclude live sign-in, Next HTTP dispatch, production proxies, screen readers and physical touch. They use no shared database, agent, provider, work dispatch, full build or deployment.

## Integration with Saved comments

The local candidate includes `ca63a5d7` as `90677594` after [Check delivery](owner-delivery-view.md). The combined run passed 200 tests with zero skips, focused strict TypeScript and Git whitespace checks. Run the initial suites from [the delivery view checks](owner-delivery-view.md#local-checks) with the three private clients described above. Include these additional suites before generating the focused TypeScript configuration.

```zsh
suites+=(
  'app/(main)/dearbuild/'{filed-comments,filed-comments-owner-journey,access-denial}.browser.test.ts
  lib/build/{feature-comments.db,feature-comments-api,review-note-association.db,review-note-history.db}.test.ts
)
```

The owner opened an original behind 25 newer observations. A rename kept the comment available. A correction between reads removed it from the previous feature. Explicit removal left no current feature assignment. The desktop and phone checks preserved unsent feedback and a name edit.

At this checkpoint the two views tracked filing revisions separately. The follow-up below unifies them. The per-feature list remains limited to 20 references.

## Shared revision verification

On base `90677594`, offline Chrome showed the original in Product under assignment 4 after **Check delivery** had seen removal 5. After Product saw removal 5, Saved comments accepted both delivery and filing review at 4. The regression checks now reject both stale paths. They also check another event, a fresh Workspace session, and recovery of an exact older receipt. A late successful correction raises the minimum for the next Product refresh. [Browser checks](../../app/(main)/dearbuild/filed-comments.browser.test.ts)

All 123 intercepted Chrome tests and three real-handler journeys passed with zero skips. The intercepted suites were `filed-comments`, `review-note-filing`, `access-denial`, `saved-comments`, `review-note-features-view` and `product-overview`. The real-handler suites were `filed-comments-owner-journey`, `filing-owner-journey` and `compare-owner-journey`. They used disposable PostgreSQL 17 on private Unix sockets and the current Prisma schema in an isolated source archive.

Focused strict TypeScript passed under the local heavy work gate. It covered the Workspace, middleware, fixture and all nine browser suites. Git whitespace checks passed. The acceptance limits above also apply to this run.
