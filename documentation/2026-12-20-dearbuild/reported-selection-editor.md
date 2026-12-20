# DearBuild reviewer-reported selection editor

The [owner decision](capture-boundary.md) approves this wording for the pilot. Live saves stay off.

The [selector](../../components/dearbuild/library-review-selection.tsx) reads the selection source from the [browser receiver](reported-selection-browser.md) through `transport.bindSave.selectionSource`. It passes that source to the [comment editor](../../components/dearbuild/library-review-editor.tsx). A caller that supplies a transport cannot supply a separate label. Only standalone tests with a direct save callback pass `selectionSource="reviewer-reported"` to the selector.

The editor shows **Reviewer-reported** next to the selected control, page or region. **Save comment** has this description.

> This selection comes from you. If you close the tab after you press Save, your comment may still be saved.

Cancel and Escape close an unsent draft without sending it. If the editor cannot confirm a save, check **Saved comments** first. In the same active editor, **Try again** reuses the original event ID and exact request body. The editor shows **Comment saved** only after a matching receipt.

The initial capture and mode stay bound for the life of the editor. A change to either makes the binding stale. Returning to the original mode cannot restore the binding. An unsent draft can move to an explicitly chosen target. An uncertain submission cannot move or retry after the binding becomes stale.

The prop controls browser copy and local binding validity. The prepared request still contains only the event ID, comment, optional goal and selection. HTTP, history and storage are outside this change. The pilot has no application caller.

## Offline verification

The private test archive used base `8186c2262` and only the four component and fixture changes. Its Git tree was `425fff9b2c2baedfdffaa94dfe5916e265153642`. All 36 focused tests passed with zero failures and zero skips. Focused strict TypeScript and Git whitespace checks passed.

[Chrome 159 browser cases](../../tests/dearbuild-picker/library-selection.browser.test.ts) covered both modes at 1280 × 844 and 390 × 844. They checked the dialog description, Save guidance, keyboard selection, touch, cancellation and focus return. They also checked lost replies, suspension, exact retry bytes, the original prepared object and mode changes. The [editor cases](../../tests/dearbuild-picker/review-editor.browser.test.ts) and [note cases](../../lib/build/review-note.test.ts) covered existing safeguards.

Reproduce the check under the local gate with the [private archive procedure](../2026-12-19-dearbuild/combined-checks.md). Use a temporary Git index seeded from the pinned base. Include the two browser suites and the note suite in the focused check. No Prisma generation is needed.

The browser intercepted every request and used an in-memory Save adapter. These tests cover browser behavior with simulated replies. The [capture boundary experiment](capture-boundary.md#offline-verification) provides the separate evidence for a request that finishes after tab closure.
