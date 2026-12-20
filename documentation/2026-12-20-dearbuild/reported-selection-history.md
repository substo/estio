# DearBuild 3.4b2d4c2 · Reviewer-reported selections in owner history

Open an original in **Saved comments** or in **Product → Filed comments**. Look beside **Studio Library target** for **Reviewer-reported**. The explanation reads “This selection comes from the reviewer.”

Both views use the label only when the exact, validated owner detail includes `selectionSource: "reviewer-reported"`. Older originals without the field appear without a source label. The release revision and build ID appear in separate fields in Saved comments.

Lists, filing information, delivery evidence and Project guidance omit the label. Filed comments checks the selected reference, exact original and current routing before showing the detail. The [existing history contract](reported-selection-storage.md#history-and-recovery) governs access. The [capture boundary](capture-boundary.md) describes the separate pilot Save policy.

## Local checks

The pinned archive tree `84218157a10c83cd96b66a0c37280931d4d3f6a3` passed **153 Chrome tests with zero failures or skips**. Focused strict TypeScript 5.9.3 and Git whitespace checks passed. Chrome 159.0.8154.108 used intercepted replies. The private Prisma 6.19.2 schema check reported the existing `SetNull` warning. The scratch archive and generated client were removed.

The [Saved comments](../../app/(main)/dearbuild/saved-comments.browser.test.ts) and [Filed comments](../../app/(main)/dearbuild/filed-comments.browser.test.ts) cases use intercepted replies. They check labelled and older originals at 1440 × 844 and 390 × 844. They cover control, page and region labels, explanatory text, keyboard focus, draft retention and viewport overflow. They reject invalid sources, mismatched originals, obsolete replies and replies blocked by access denial. The [Project guidance checks](../../app/(main)/dearbuild/guidance.browser.test.ts) check that the source stays in private detail.

To reproduce, seed a temporary `GIT_INDEX_FILE` from `9f0be8a1823ca890008e46ef9812b1746fcbb6ef`. Add only the three view files and three focused test files. Use the resulting tree with the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md). Run inside the Mac typecheck gate with an empty home and blocked Node network calls. The shared type declarations predate the required Build tables. Generate the pinned Prisma client in the archive with [private path guards](guidance-consent-storage.md#local-checks). Use only the candidate schema for this check.

Run strict TypeScript for the three view files and the three focused suites with emit and incremental output disabled. Run the intercepted browser suites serially.

```zsh
node --v8-pool-size=2 --require ./offline.cjs --import tsx --test --test-timeout=90000 --test-concurrency=1 --test-reporter=tap \
  'app/(main)/dearbuild/'{saved-comments,filed-comments,guidance,access-denial,review-note-filing,review-note-features-view,product-overview,locate-saved-comment}.browser.test.ts
```

These fixtures cover view behavior with simulated account and API replies. Live sign-in, database access and deployment are outside this check.
