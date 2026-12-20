# DearBuild 2.3c2a — Read decisions and record feedback

Base `9e19b630c11eacbe4e51a4de771186e0409e61b1`. Task branch `t3/dearbuild-memory-feedback`. The registered task checkout retains the unpublished commit.

## Owner view

Open a confirmed feature or assigned process in Product. Choose **Decisions and feedback** below **Ask or change something**. The view shows the record name, area and edition. With both apps visible, a shared record asks you to choose **Shared history**, **Estio** or **Substo**. An edition filter selects that exact edition. The workspace sends no memory request until you open a specific history.

The view separates current decisions and goals, pending changes, original feedback and earlier revisions. Reasons and original words open on demand. Several decisions can point to the same original, which appears once on that page. **Next page** follows the server cursor. **Previous page** reloads the earlier page. A partial page says that the rest of the history can contain more guidance. Each page checks its own active revisions and their exact sources.

## Feedback and recovery

**Record feedback** sends your two fields as plain text with three independent submission identifiers. The view checks the receipt and reads the history again. It reports a saved original after an exact receipt or a matching original read from the server. Current guidance always comes from a page response.

Unsent drafts stay in the current page session and belong to one subject, revision and edition. A conflict refreshes Product and the exact history when the selected revision still matches. After a revision change, reopen the confirmed record and choose **Restore draft here** to attach unsent words to the new revision. If the earlier send has an unknown outcome, the view keeps the original intent. It can retry that exact intent on the same revision. On a newer revision, find the exact recorded original in the history before proceeding.

A disabled response closes memory, clears its drafts and stops new memory requests for the page. A late 401 or 403 clears the whole workspace. Other obsolete responses cannot update the new selection. The server rollout and the review, identity and execution workflows remain separately gated. See [the request and recovery contract](memory-api.md).

## Local checks

Used the [scratch setup](combined-checks.md) with the canonical dependency symlink, Node 26.6.0 and private Prisma 6.19.2 clients for both schemas. Network access was denied during client generation. The focused run used Chrome and intercepted requests from the real React and Form views at 1440 × 844 and 390 × 844.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{access-denial.browser,status}.test.ts \
  lib/build/{features,product-links,product-map-identity,conversations,workspace-view,product-memory,library-history}.test.ts
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 93 focused tests passed with zero skips, including 46 intercepted browser tests. Strict targeted TypeScript and Git whitespace checks passed.

The [browser cases](../../app/(main)/dearbuild/access-denial.browser.test.ts) exercise no idle memory requests, disablement, edition choice, empty and populated history, paging in both directions and source disclosure. They also cover invalid pages, exact feedback capture, receipt mismatch, manual retry, conflict, draft recovery, changed selection, access denial, keyboard focus and horizontal overflow. The TypeScript check uses strict mode for the DearBuild UI and tests, the seven listed library tests and their imports.

This evidence covers synthetic responses and a simulated phone viewport. Signed-in acceptance, real-device and screen reader checks, database-backed end-to-end verification and large-history timing remain open. Decision proposals, reviews and identity creation belong to later slices.
