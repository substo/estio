# Routing preview in Saved comments · 4.3a2

Open a saved Library comment and choose **Check delivery**. When the check finishes, choose **Preview routing**. The preview uses the checked filing revision. It shows routing advice and the delivery evidence returned with that advice. An earlier receipt keeps its original classification, including after removal. [View](../../app/(main)/dearbuild/review-note-delivery.tsx) · [Request and response contract](routing-owner-preview.md)

After a correction or failed preview, choose **Refresh delivery** to check the latest filing and evidence. Then choose **Preview routing** again. The view drops obsolete advice when the owner leaves the comment, opens filing or guidance, or loses access. Filing drafts and exact retry requests stay in the filing flow.

## Local evidence

Staged code tree `1f687ae6dead5fc4a6bbcd71d5b3d6b354981e50` passed 160 tests with zero skips. Focused strict TypeScript 5.9.3 and Git whitespace checks passed. The run used Node 26.6.0, Chrome 159.0.8154.108, PostgreSQL 17.10 and private Prisma 6.19.2. Prisma reported the existing `SetNull` warning.

The offline Chrome cases exercise keyboard use and focus at 390 × 844 and 1440 × 844. They cover unfiled comments, ideas, incomplete work, an earlier receipt after removal, filing conflicts, stale replies, drafts and access loss. The real-handler journey passes the browser requests through middleware with a synthetic owner and disposable PostgreSQL. It verifies removal, a correction between the reads, refreshed advice and owner revocation. The fixture checks that preview reads leave its saved data intact. [Chrome cases](../../app/(main)/dearbuild/review-note-filing.browser.test.ts) · [Handler journey](../../app/(main)/dearbuild/filing-owner-journey.browser.test.ts)

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) under the local work gate with the current schema only. Use the [offline Chrome arguments](locate-saved-view.md#offline-verification) and block external fetches. Run strict TypeScript with no emit or incremental output. Include Workspace, middleware, the owner and Locate fixtures, and these suites.

```zsh
suites=(
  'app/(main)/dearbuild/'{review-note-filing,filing-owner-journey,review-note-features-view,saved-comments,guidance,filed-comments,access-denial,locate-saved-comment}.browser.test.ts
  lib/build/{routing-owner-preview-api,routing-owner-status-api,routing-owner-status.db}.test.ts
)
node --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 "${suites[@]}"
```

The check uses simulated sign-in, synthetic data and one browser engine. Live sign-in, physical touch, assistive technology and deployment are outside this run.
