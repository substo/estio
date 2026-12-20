# DearBuild 2.4b2 — Resume a Product discussion

19 December 2026 · Local branch `t3/resume-owner-discussions` · Base `51e70c917c5d144f3bf2bf39e58f6f63ac411bf9`

## Owner flow

1. Expand one confirmed feature or assigned process. Open **Product overview**. Choose **Estio** or **Substo** if the record is shared and the filter shows both.
2. Choose **Open discussions**. Each button shows a list position, local update date and time, and saved Product revision. The list omits titles, messages and identifiers. The position distinguishes equal times.
3. Choose a discussion to check it and open Talk. A current discussion supports the existing reply, history and plan controls. Start still needs an eligible plan, model, queue status and worker contact. Opening a discussion sends no command.
4. Choose **Back to discussions** or press Escape. The overview keeps the edition, position and focus. An unsent reply stays with that discussion, selection and edition in page memory. Existing Product feedback and Talk drafts stay separate.

**Review required** permits inspection only. An older revision or a review flag from the list, Talk or workspace holds the discussion for the page session. This hides reply, history requests, archive, Start and related individual approvals. Review the current Product record separately before starting another discussion.

## Checks and recovery

The [list](../../app/(main)/dearbuild/product-discussions.tsx) uses the [owner memory session](../../app/(main)/dearbuild/product-memory.tsx) and [2.4b1 contract](subject-discussions.md). The switch stays off by default. Opening Product, reading an overview and polling the workspace make no discussion list request.

- The list requires HTTP 200, the complete strict response and the selected ID, revision and edition. Verified links can be incomplete. Unknown means the lookup found no verified link. A review result shows only returned links. The limit warning also appears for an empty result.
- Each explicit open uses a fresh same-origin Talk detail GET. The [detail checks](../../app/(main)/dearbuild/use-discussion.ts) apply to the first read, further reads and command responses. They require the selected planning ID, an open state, the original subject and edition, and the saved revision. A known thread cannot change. The timestamp cannot go backwards. Workspace data can block a changed selection but cannot supply the sheet transcript.
- A later open, read or write invalidates an earlier read. Reopening during a write waits for it to finish before checking the destination. A rename closes the old selection. A failed check closes the discussion and refreshes Product. Select the current record again. A failed refresh offers **Refresh Product**.
- A rejected list request needs corrected input. A conflict requires a fresh selection. Invalid or interrupted list responses allow an explicit retry. Even a late disabled response closes the memory views and clears their drafts. A late 401 or 403 ends access to the whole workspace.

## Local verification

Used the [guarded test recipe](combined-checks.md) with the task UI copied into the isolated candidate. The checkout lacked a dependency link. I linked the canonical packages for reading. One temporary script copied both Prisma packages privately and ran the guarded generation block with network access blocked. It generated both Prisma 6.19.2 clients under the checked temporary root and used an exit trap for cleanup. Node 26.6.0 ran the suite serially with disposable PostgreSQL 17.10 on private Unix sockets.

```zsh
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'*.browser.test.ts 'app/(main)/dearbuild/status.test.ts' \
  lib/build/{subject-discussions.db,product-memory-api.db,conversations,workspace-view,product-map-identity}.test.ts
python3 scripts/local-heavy-work.py run typecheck nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc -p focused.json --pretty false
git diff --check
```

All 151 focused tests passed with zero skips, including 18 discussion browser cases. Strict targeted TypeScript and Git whitespace checks passed. The compiler extended the repository settings for DearBuild UI and tests, middleware, the listed Build modules and their imports. It disabled emit and incremental output. The tested UI and test files matched the staged files byte for byte. The temporary directory was removed on exit.

The [offline Chrome tests](../../app/(main)/dearbuild/subject-discussions.browser.test.ts) exercise 1440 × 844 and 390 × 844 viewports. They check tied times, keyboard focus, Tab containment, Escape, scroll, draft retention and width. They cover an older jobless discussion, a cached conversation, revision and edition conflicts, stale results, malformed data, delayed writes, review and denial.

The [Library owner test](../../app/(main)/dearbuild/library-owner.browser.test.ts) passes browser requests through middleware and the actual handlers with simulated Clerk. After the rename, Substo finds no verified link. Estio opens the exact queued conversation by its saved ID. Reading the list and transcript leaves the discussion, journal and paused control unchanged. No job starts.

## Limits

These checks exclude live sign-in, full Next.js HTTP dispatch, physical phones, screen readers and agent delivery. The browser cannot authenticate remote thread ownership. A change between requests can still occur. Existing server checks and [activation gates](project-isolation-audit.md) remain necessary. No worker, real model, shared database, full build, push, release integration or deployment ran.
