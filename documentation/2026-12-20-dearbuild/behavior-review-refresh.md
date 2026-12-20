# DearBuild 4.5e5 · Check the comparison before review

The import comparison shows results from the last check. Select **Review difference** to check again before opening the read-only detail. Close the detail with **Close review**. Open it again to make another check.

The dialog uses its existing reader. It checks the current Product record and validates the fresh reply before it opens the detail. The entire comparison must match the one selected for review. The match includes the edition, feature revision, public citations and outcomes for all three criteria.

If the comparison changes, the dialog displays the fresh result with an explanation. Select **Review difference** again if the new result still has a supported conflict. A missing, invalid or failed reply clears the previous result. A denial blocks reads through that binding.

Changing Product scope, closing the dialog or losing the binding discards the review. Hiding the tab closes the detail and discards a pending review check. **Refresh comparison** closes the detail and can replace a pending review check. Late replies cannot open discarded reviews. The comparison remains read-only.

## Local checks

The measured Chrome journey reads the approved Substo sample and observed Studio imports from disposable PostgreSQL. It rechecks a matching conflict and opens its detail. The test owner then supersedes the sample without changing the Product revision. **Review difference** alone finds the change and leaves the detail closed. The new reviewed sample confirms agreement. The journey checks that only the three explicit owner writes changed the saved state.

The Chrome fixtures cover keyboard use, focus, changed citations and outcomes, read failures, late replies, denial, binding loss and tab hiding. They use the existing Product layout and synthetic responses.

Use the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md) and [Prisma path checks](guidance-consent-storage.md#local-checks). The run uses the local gate, a private index on `96a8377dcb3a7d674c86ca2858c940798a964e78`, the default scratch client and offline Chrome. Production supplies no reader. The checks use simulated sign-in with no serving app, live service, shared database or deployment.

Private tree `206850083282f0c15a11e239dd6f6a70419414de` passed 27 tests with zero skips. The focused strict TypeScript and Git whitespace checks passed. Prisma 6.19.2 validated and generated the private client with the existing `SetNull` warning. Only this evidence changed after the run.

[Chrome journey and fixtures](../../app/(main)/dearbuild/behavior-comparison.browser.test.ts) · [Measured comparison inputs](behavior-comparison-journey.md)
