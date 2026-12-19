# DearBuild 2.4c3b — Review pending decisions in Needs you

The registered local branch `t3/pending-decision-disclosure` fast-forwarded to `514c819c0c518a8ced0fe053f2b6c2d005e22ea3` before edits. The checkout stays available for unpublished integration.

## Owner steps

1. Open **Review decisions** under **Needs you**. The workspace count and empty message cover workspace items only. The list checks pending decisions and goals on demand.
2. Check the name, edition, version and history position. Choose a proposal. Compare the proposed and current guidance, reasons and original feedback. Enter a review reason.
3. Accept, replace or dismiss the selected version. This changes Product guidance only. Starting work, merging and deploying require their own approvals.
4. Choose **Refresh decisions** to check the list again. A complete empty result means no pending proposals at that check. A partial list warns about additional proposals.

## Session and recovery

The [workspace](../../app/(main)/dearbuild/workspace.tsx) supplies the same memory session to Product, Talk previews and Needs you. The [disclosure](../../app/(main)/dearbuild/pending-decisions.tsx) verifies references against a successful refresh of the unfiltered Product data. The ordinary workspace poll never requests pending decisions. A failed refresh or changed identity removes the affected selection. A conflict refreshes Product and the list once. Choose a proposal again.

[Product history](../../app/(main)/dearbuild/product-memory.tsx) opens the [review form](../../app/(main)/dearbuild/memory-review-form.tsx) from the selected page at position minus one. Opening it needs one history request. Only one memory editor can own the session at a time. Escape and **Close review** return focus to the selected proposal. Unsent reasons follow the exact comparison between views. An earlier version stays available for copying. Shared, Estio and Substo keep separate histories.

A valid receipt triggers a new read at the same cursor. A missing or malformed receipt keeps the submitted command. Check history or deliberately retry the same command against the exact selection. Use **Decisions and feedback** in Product for other records, changed identities or later pages. Disablement clears memory for the page. A late 401 or 403 clears the private workspace and its drafts.

## Local verification

The [mounted workspace tests](../../app/(main)/dearbuild/access-denial.browser.test.ts) and [disclosure tests](../../app/(main)/dearbuild/pending-decisions.browser.test.ts) use headless Chrome with intercepted requests. The disclosure fixture now uses the production review controller. Checks at 390 × 844 and 1440 × 844 cover keyboard focus, layout, empty and populated results, saved reasons and the workspace timer. Additional cases cover multiple proposals, changed citations, failed Product refresh, rename, late denial and exact recovery.

The [Library owner journey](../../app/(main)/dearbuild/library-owner.browser.test.ts) exercises the mounted controls, middleware and real handlers with simulated Clerk and disposable PostgreSQL.

1. The renamed feature showed the Estio draft at revision 5, current guidance at revision 4 and original feedback at revision 1.
2. A competing edit created revision 6. The review of revision 5 returned HTTP 409. All journal events stayed unchanged during rejection.
3. The refreshed list contained only revision 6. The previous reason remained available to copy. The fresh comparison required a new reason.
4. Replacing revision 6 created revision 7 once. The test discarded the receipt after commit. **Check history** confirmed the exact event. Refresh returned a complete empty list. The paused control row and queued discussion stayed unchanged. No job appeared.

The [guarded recipe](combined-checks.md) used the staged Git tree, Node 26.6.0 and PostgreSQL 17.10 on private Unix sockets. The canonical dependency link was read-only. The isolated script copied Prisma 6.19.2 packages privately, blocked network access during both guarded generations and removed the temporary copy on exit. The strict check included the DearBuild modules, memory route, middleware, focused tests and imports. It disabled emit and incremental output.

```zsh
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'*.browser.test.ts 'app/(main)/dearbuild/status.test.ts' \
  lib/build/{pending-decisions.db,product-memory-api.db,product-memory-store.db,product-memory.db,product-memory,workspace-view,workspace-scope.db,features,access,operator-recheck.db,project-access.db,briefing-search.db,briefing-work.db,subject-briefing.db,subject-discussions.db,library-history,product-map-identity,conversations,product-identity-store.db,product-links-api.db,product-identity-page.db}.test.ts \
  lib/auth/{dearbuild-product-routing,host-brand,host-routing-policy,estio-public-site-policy}.test.ts
```

All 408 focused tests passed with zero skips. I then added a shared-history case for rejected review reasons across all three scopes. All 20 pending browser tests passed in the final repeat with zero skips. These totals overlap. The first strict check exposed a missing optional history state type. Both the broader run and final repeat passed strict targeted TypeScript after correction. Git whitespace checks passed.

## Limits

The owner memory switch and all other switches remain unchanged. The owner memory default stays off. The verification used synthetic fixtures only. No live sign-in, shared database, credentials, worker, full build, publication, release integration or deployment was involved. Physical devices, screen readers and production latency remain unverified. Signed-in acceptance remains a separate step.
