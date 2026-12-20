# DearBuild 2.4a2 — Product overview

The task branch `t3/product-overview-ui` fast-forwarded to `4426cd6cc0eea391d7d83e37e7bc8e376bcc713f` before edits. The registered checkout is retained for local integration.

## Open an overview

Expand a confirmed feature or assigned process in Product. Choose **Product overview**. If the record is shared and the Product filter is **Both apps**, choose **Estio** or **Substo**. Switching editions replaces the overview. Escape closes it and returns focus to the button.

- **Current** shows accepted decisions and goals by scope. Open **Reason and citations** for the review reason and exact guidance and feedback revisions. Shared guidance and edition guidance remain separate. The view reports overlap and omissions. **Implementation evidence** can show observations and source references from the Product record. Its release status is unknown.
- **Next** lists verified open tasks by stage. **Ideas** lists unapproved job proposals. The view reports unknown work, links that need review and lookup limits. Choose a job title to open its typed Product link. A job outside the recent workspace list can open in the existing read-only summary.
- **Decisions and feedback** keeps original words, owner drafts and the review controls. The overview shares its disclosure session. The existing Work group remains available for workspace actions.

## Request and recovery

The overview uses the memory session and access boundary. It reads only after an explicit selection. It checks HTTP 200, the strict result schema and the current ID, revision, edition, kind, scope and name. [Overview UI](../../app/(main)/dearbuild/product-overview.tsx) · [Memory session](../../app/(main)/dearbuild/product-memory.tsx) · [Access boundary](../../app/(main)/dearbuild/access-boundary.tsx) · [API contract](product-overview-api.md)

- A late 401 or 403 clears the workspace. A disabled 404 closes overview and history and clears their private state for the page.
- A 409 refreshes Product. Choose the current record again after the refresh. If the refresh fails, **Refresh Product** retries the workspace read only. A rename or edition change requires a new selection.
- An invalid request stays blocked for the same selection in the page session. A malformed response, interrupted read or temporary failure leaves the overview unavailable. **Retry overview** reads the still-current selection.
- A late success cannot replace the result for a newer selection or reopen an overview. Existing workspace polling can close an obsolete overview. It does not read another overview.

## Local verification

The run used Node 26.6.0 and the canonical dependency link. It generated both Prisma Client 6.19.2 versions in a temporary copy with private Prisma packages and blocked network access. It used disposable PostgreSQL 17 on private Unix sockets. It ran serially at reduced priority after checking the local heavy-work gate. [Isolated test setup](combined-checks.md)

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'*.browser.test.ts 'app/(main)/dearbuild/status.test.ts' \
  lib/auth/dearbuild-product-routing.test.ts \
  lib/build/{briefing-work.db,subject-briefing.db,library-history,product-identity-page.db,product-memory-api.db,product-links-api.db,product-map-identity,features,workspace-view}.test.ts
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
git diff --check
```

All 171 focused tests passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The TypeScript configuration extends the repository settings and includes the above tests, DearBuild UI and middleware. It disables emit and incremental output.

- The Chrome cases exercise both editions and an assigned process at 390 × 844 and 1440 × 844. They check keyboard disclosure and focus, long prose and titles, and empty and partial results. They also check work stages, older typed job links, invalid responses, manual retries, stale selections and late denial. List rendering and workspace polling leave overview reads idle. [Offline Chrome cases](../../app/(main)/dearbuild/product-overview.browser.test.ts)
- The Library test renames **Add source** to **Import video** and returns through the old name to open both overviews. The browser requests pass through actual middleware and handlers with simulated Clerk and disposable PostgreSQL. Estio returns decision 4 and its original feedback revision 1. Substo returns decision 2 and its own original feedback revision 1. Estio edit 5 stays pending in the review history. Both reads preserve the complete journal and paused control. Job and conversation counts stay at zero. [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts)

Verification covers local headless Chrome and in-process handlers. Live sign-in, physical phones, screen readers and full Next.js HTTP dispatch remain unverified. The task commit is local and unpublished.
