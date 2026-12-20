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

## Combined verification

Local candidate `1ae1f791` includes the view from `26d58dff` and the [owner guidance journey](guidance-owner-journey.md). The combined run passed 92 tests with zero skips. Strict TypeScript passed across 401 matching inputs. The checks overlap the earlier view tests.

- Returning from guidance required a fresh delivery check. A filing correction discarded the earlier advice. The refreshed view showed the evidence from the same response as the advice.
- Closing the preview discarded obsolete replies. Access denial still cleared the private view. The keyboard checks covered drafts and focus at 390 and 1440 pixels.
- The owner journeys used actual handlers, simulated sign-in, offline Chrome and disposable PostgreSQL. Separate tests exercised the briefing reader and the content-free discussion inspection. No live discussion was inspected.

Use the same archive procedure with a private home and the legacy and current clients. The existing Prisma `SetNull` warning remains. Select the following files for the combined run.

```zsh
suites=(
  'app/(main)/dearbuild/'{review-note-filing,guidance,saved-comments,guidance-owner-journey,compare-owner-journey,filing-owner-journey,filed-comments-owner-journey}.browser.test.ts
  lib/build/{routing-owner-status.db,routing-owner-preview-api,routing-owner-status-api,routing-inspection.db,review-guidance-http.db,agent-briefing.db}.test.ts
)
node --require ./offline.cjs --import tsx --test --test-timeout=150000 --test-concurrency=1 "${suites[@]}"
```
