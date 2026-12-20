# DearBuild 2.2c2b2 — Product link navigation

19 December 2026 · Local branch `t3/dearbuild-product-link-navigation` · Base `a18e3708bc7f7b588f02c4dc1a12cea35984594e`

This change addresses the browser part of [audit P2.1](project-isolation-audit.md). The [private Product link API](product-link-api.md) selects each destination. Product checks the result against the complete workspace map before opening it.

## Operator steps

- Open an existing bookmark. DearBuild sends the original fragment, including the leading `#` and any escapes. A raw task ID takes priority, including an ID that starts with `job:`. Use `#!job/<id>` for one task or `#!subject/<id>` for a confirmed feature or process. Each typed link has only one meaning.
- In Product, type a former approved name in Search. Typing filters the list locally. Select **Find former name** or press Enter to submit the name. **Both apps** sends no edition. If prompted, choose Estio or Substo to submit the same selector again. A successful name lookup clears the text filter and puts the current typed subject link in the address bar. The name stays out of the URL.
- A link can reveal Done in the default view. Explicit filters still apply. **Clear filters and retry** requests the same selector with Both apps and the default filters. A missing result or a result that needs review opens nothing. Check the original selector and edition. On a temporary failure or changed snapshot, use **Retry link** after the workspace refreshes.
- A current task opens under its unique matching entry. A task outside the list has a separate read-only title, ID and state. Dropped tasks show **Dropped**. Neither summary offers commands or a conversation link. Talk uses the exact task ID from the current job or execution conversation. Planning keys alone cannot open older tasks.
- **Review in Product** saves the draft in this page and waits for a new snapshot before checking the typed subject. Choose **Ask or change something** on a confirmed record to attach it again. **Return to draft** keeps the original selection. The existing [Talk checks](talk-identity-ui.md) still control submission and Start. Reload and access denial clear the saved draft.

## Browser safeguards

[Navigation](../../app/(main)/dearbuild/product-navigation.ts) uses the [access boundary](../../app/(main)/dearbuild/access-boundary.tsx) for the same-origin POST. A newer selection, search, filter or snapshot can invalidate a pending reveal. The HTTP request can still report denial. Any 401 or 403 ends the page session, including its polling and open sheets. A poll can invalidate an open association. It never submits another link request on its own.

[Destination checks](../../app/(main)/dearbuild/product-destination.ts) validate the selector independently after the response passes `productLinkResult.safeParse`. They compare job titles, states and ownership, and check subject IDs, kinds, primary areas and editions. Duplicate or split keys and new occupants can veto a redirect. Display-only buttons accept only the corresponding display result. They leave no ambiguous new fragment. The existing 200-task window, identity history, approvals, worker behavior and route contracts are unchanged.

## Offline verification

Used the [scratch setup](combined-checks.md) with the canonical dependency symlink, Node 26.6.0 and private Prisma Client 6.19.2 generations for both schemas. Copied the task UI and tests into the disposable source copy. Checked local heavy-work status and ran serially at reduced priority.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=spec \
  'app/(main)/dearbuild/'{access-denial.browser,status}.test.ts \
  lib/build/{features,product-links,product-map-identity,conversations,workspace-view}.test.ts
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
```

All 69 focused tests passed with zero skips. Strict targeted TypeScript passed for all DearBuild UI and test files, the five listed library tests and their imports. The configuration extended the repository settings with strict mode enabled and incremental output and emit disabled. Git whitespace checks passed.

The [browser fixture](../../app/(main)/dearbuild/access-denial.browser.test.ts) rendered the real React views and Form styles in headless Chrome at 1440 × 844 and 390 × 844. It intercepted fetches and blocked other network access. Cases covered reload and Back, exact request bodies, collisions, old and dropped tasks, keyboard focus, empty and filtered states, phone overflow, edition choice, draft reattachment, unavailable actions, malformed replies, changed maps, out-of-order reads and late denial.

## Limits

The browser used synthetic snapshots and responses. The [handler tests](product-link-api.md) cover the ledger cutoff separately. Signed-in navigation, physical phones, screen readers and the combined pre-write audit remain open. Keep the reader compatibility and recovery gates before shared writes. No shared database, credentials, worker, live service, full build, push, release integration or deployment formed part of this check.
