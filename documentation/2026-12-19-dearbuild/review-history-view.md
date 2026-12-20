# DearBuild 3.5a3 — Saved Studio Library comments

Local candidate based on `4673370f8086cd8e02d1208824b9cdcd06b15941`.

Wait for DearBuild to confirm the normal Workspace. Open **Saved comments** in its header. If the first load fails, choose **Retry refresh**. The [lookup-only trial](../2026-12-20-dearbuild/owner-lookup-ui.md) excludes Saved comments. The [private Product memory session](review-history-api.md) checks current owner access without a Studio Location or an active Review.

The dialog requests the recent references when the owner opens it or chooses **Refresh comments**. It keeps the server order and shows the Library target and local recording time. A partial response identifies the 20 most recent comments and reports that older comments exist.

Select one reference to read the original comment and optional goal. The reader renders plain text and preserves whitespace. The detail groups the saved target, viewport, recording time, edition and release under **At the time of the comment**. Product continues to show current behavior and work status. Use **Back to recent comments** to return focus to the selected reference. Escape or Close returns focus to **Saved comments**.

## Access and failure

- The view sends the two existing read commands to `POST /api/build/product-memory`. It validates HTTP 200 responses and checks the requested event ID before showing detail. A valid null detail means the comment is unavailable.
- A failed read shows a recovery action. A rejected request shows an error without a retry for that request. The view discards obsolete results on refresh, Back, close or workspace teardown.
- The [shared access boundary](access-denial-view.md) handles HTTP 401 and 403, including late denials. It clears the workspace and focuses **Reload DearBuild**. An HTTP 404 closes Saved comments for the page. The canonical disabled response also closes the shared Product memory surface.
- The dialog keeps original prose in memory for the open detail. It sends no writes and runs no history timer. It leaves Product and Talk drafts in their existing session during ordinary browsing and temporary read failures.

## Verification

Run this selection from a scratch source copy with the guarded private Prisma setup in [combined checks](combined-checks.md). Use the current schema. This selection needs no legacy client. Use local Chrome and the private PostgreSQL binaries. Pass `--disable-gpu` in the scratch Chrome launch arguments if needed.

```sh
node --import tsx --test --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{saved-comments.browser,access-denial.browser,status}.test.ts \
  lib/build/{review-history-api.db,review-note-history.db}.test.ts
```

The browser fixture renders the real Workspace, Form dialog and shared access boundary with synthetic responses. It covers keyboard focus and Escape at 390 × 844, and the populated and long-text views at 390 × 844 and 1440 × 844. It checks ordered references, partial and empty results, original whitespace and safe text rendering, invalid and missing responses, retry, late responses, disabled memory, access denial and preservation of an unsent Product draft.

The combined run passed 98 tests with zero skips. The run used installed Chrome with GPU acceleration disabled in scratch, private Prisma Client 6.19.2 and disposable PostgreSQL 17. A later Chrome launch stalled. A separate rerun passed all eight Saved comments browser cases.

Strict targeted TypeScript and Git whitespace checks passed. The TypeScript check uses `strict: true`, `incremental: false` and `noEmit: true`. It includes the DearBuild page, workspace, Saved comments and access-denial browser tests, the history API test and their imports.

The API and service tests use simulated authority and disposable PostgreSQL. Signed-in navigation, physical touch, screen readers and production forwarding remain unverified. Feature association, placement recovery within Studio and pilot rollout remain separate work.
